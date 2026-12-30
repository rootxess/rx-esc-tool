import { t } from './i18n';
import { phone, store } from './phone';
import type { Settings } from './protocol/settings';
import { FD, session, tables } from './session';
import { nameOf, rulesFor, tuneOf, type Tune } from './tune';

/** Копия помнит прошивку: на другой часть полей может не подойти. */
export type Copy = { id: string; at: number; device: string; can: number; name: string; model: string; version: string; firmware: string; values: Settings };
const copies = store({ list: [] as Copy[] }, 'copies');
export const useCopies = () => copies.use((s) => s.list);
export const copyOf = (id: string) => copies.get().list.find((c) => c.id === id);

/** Только по кнопке: сами копии приложение не делает. */
export function saveCopy() {
  const tune = tuneOf();
  const { key, version } = session();
  if (!tune || !key) return false;
  const at = Date.now();
  const copy: Copy = { id: String(at), at, device: key, can: tune.id, name: nameOf(tune.id), model: version?.model ?? '', version: tune.version, firmware: tune.version === FD ? version?.firmware ?? '' : tune.version, values: tune.now };
  copies.set({ list: [copy, ...copies.get().list] });
  return true;
}
/** FarDriver по копии не пишем: на нём возврат разом ещё никто не проверял. */
export const canRestore = (c: Copy) => c.version !== FD;
export const removeCopy = (id: string) => copies.set({ list: copies.get().list.filter((c) => c.id !== id) });

/** Чем копия отличается от контроллера. Своему контроллеру возвращаем и то, что на чужой не переносим. */
export const compareCopy = (c: Copy, tune: Tune) =>
  tune.r.carry(c.values, tune.now, rulesFor(c.version).at, c.device === session().key && c.can === tune.id);

const two = (n: number) => String(n).padStart(2, '0');
export function when(at: number): string {
  const d = new Date(at);
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toDateString() === new Date().toDateString() ? t.todayAt(time) : `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()}, ${time}`;
}

export function shareCopy(c: Copy) {
  const r = rulesFor(c.version);
  const settings = Object.fromEntries(tables[c.version].params.map((p) => [p.key, { name: p.en, value: c.values[p.key], shown: r.show(p, c.values[p.key]).replace(/[\u00a0\u2060]/g, ' ') }]));
  const text = JSON.stringify({ app: 'RX ESC', saved: new Date(c.at).toISOString(), model: c.model, firmware: c.firmware, controller: c.name, can: c.can, settings }, null, 2);
  const name = `rx-esc-copy-${c.model}-${c.firmware}-${new Date(c.at).toISOString().slice(0, 16).replace(/\D/g, '')}.json`.replace(/[^\w.-]+/g, '-');
  return phone.share(name, text);
}
