import { t } from '../i18n';
import { store } from '../phone';
import { prefs, useLook } from '../prefs';
import type { Settings } from '../protocol/settings';
import { differs } from '../protocol/write';
import { onRead, session, tables, useSession } from '../session';
import { rules, type Context, type Rules } from './rules';

const cache: Record<string, Rules> = {};
const look = () => {
  const en = prefs.get().lang === 'en';
  return { en, terms: en || prefs.get().terms === 'en' };
};
export const rulesFor = (version: string) => (cache[version] ??= rules(tables[version].params, look));

/** Правки, которых в контроллере ещё нет. Лежат на диске отдельно для каждого контроллера вместе с прошивкой, для которой сделаны. */
const drafts = store({ all: {} as Record<string, { version: string; values: Settings }> }, 'draft');
/** Что не перенеслось. own: у каждого контроллера своё, absent: эта прошивка такого не знает. */
export const skipped = store({ id: 0, own: [] as string[], absent: [] as string[] });
export function sortSkipped(to: Rules, from: Rules, keys: string[]) {
  const own = keys.filter((k) => to.own(k) || (to.has(k) && to.locked(k)));
  const names = (list: string[]) => list.map((k) => from.name(from.at(k)));
  return { own: names(own), absent: names(keys.filter((k) => !own.includes(k))) };
}
/** Только что сброшенное: сравнение предлагает вернуть. */
const dropped = store({ key: '', draft: {} as Settings });
const keyOf = (id: number) => `${session().key}/${id}`;

export type Tune = { id: number; version: string; r: Rules; now: Settings; draft: Settings; context: Context; value(key: string): number };

/** Настройки контроллера вместе с черновиком. null: их нет или прошивка закрыта. */
export function tuneOf(id = session().active): Tune | null {
  const { reads, ids } = session();
  const read = reads[id];
  if (read?.kind !== 'ok') return null;
  const r = rulesFor(read.version);
  const now = read.values;
  const kept = drafts.get().all[keyOf(id)];
  const draft = kept?.version === read.version ? tidyDraft(r, now, kept.values) : {};
  const known = Object.fromEntries(Object.entries(reads).flatMap(([k, x]) => (x.kind === 'ok' ? [[k, x.values]] : [])));
  return { id, version: read.version, r, now, draft, context: { now, draft, id, others: ids.filter((x) => x !== id), known }, value: (k) => draft[k] ?? now[k] };
}
const tidyDraft = (r: Rules, now: Settings, draft: Settings): Settings =>
  Object.fromEntries(Object.entries(draft).filter(([k, v]) => r.has(k) && !r.locked(k) && differs({ [k]: v }, now).length));

export function useTune(): Tune | null {
  useLook();
  useSession((s) => s.reads);
  useSession((s) => s.active);
  useSession((s) => s.ids);
  drafts.use((s) => s.all);
  return tuneOf();
}

// Прошивку сменили: правки проверяем по новой таблице, а о неподошедших говорим
onRead((id, now) => {
  const kept = drafts.get().all[keyOf(id)];
  const read = session().reads[id];
  if (!kept || read?.kind !== 'ok' || kept.version === read.version) return;
  const [to, from] = [rulesFor(read.version), tables[kept.version] ? rulesFor(kept.version) : null];
  const moved = from ? to.carry(kept.values, now, (k) => (from.has(k) ? from.at(k) : undefined), true) : { values: {}, skipped: [] };
  drafts.set({ all: { ...drafts.get().all, [keyOf(id)]: { version: read.version, values: moved.values } } });
  dropped.set({ key: '', draft: {} });
  if (from && moved.skipped.length) skipped.set({ id, ...sortSkipped(to, from, moved.skipped) });
});

function save(id: number, draft: Settings) {
  const { [keyOf(id)]: _, ...all } = drafts.get().all;
  const read = session().reads[id];
  drafts.set({ all: Object.keys(draft).length && read?.kind === 'ok' ? { ...all, [keyOf(id)]: { version: read.version, values: draft } } : all });
}
/** Число, равное тому, что в контроллере, из черновика уходит. */
export function edit(changes: Settings, id = session().active) {
  const tune = tuneOf(id);
  if (!tune) return;
  const table = tables[tune.version];
  const fit = Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, table.fit(k, v)]));
  save(id, tidyDraft(tune.r, tune.now, { ...tune.draft, ...fit }));
  dropped.set({ key: '', draft: {} });
}
export function replace(changes: Settings, id = session().active) {
  save(id, {});
  edit(changes, id);
}
export function drop(id = session().active) {
  dropped.set({ key: keyOf(id), draft: tuneOf(id)?.draft ?? {} });
  save(id, {});
}
export const undrop = () => edit(dropped.get().draft);
export const useDropped = () => {
  const s = dropped.use((x) => x);
  return s.key === keyOf(session().active) ? Object.keys(s.draft).length : 0;
};

/** Имя контроллера на шине. Без своего имени: номер на CAN, а единственного зовём по модели. */
export function nameOf(id: number): string {
  const { key, ids, version } = session();
  return prefs.get().names[key]?.[id] ?? (ids.length > 1 ? t.number(id) : version?.model || t.number(id));
}
export function rename(id: number, name: string) {
  const device = session().key;
  if (!device) return;
  const { [id]: _, ...mine } = prefs.get().names[device] ?? {};
  prefs.set({ names: { ...prefs.get().names, [device]: name ? { ...mine, [id]: name } : mine } });
}
