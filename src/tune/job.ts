import { store } from '../phone';
import { CMD, parseTelemetry, ReplyTimeout, type FlipskyClient } from '../protocol/flipsky';
import type { Settings } from '../protocol/settings';
import { check, Moved, writeChecked, type Checked } from '../protocol/write';
import { buzz, connect, connectNow, note, onRead, putSettings, quietly, readAgain, session, tables } from '../session';
import { edit, nameOf, replace, rulesFor, tuneOf } from './index';

/**
 * read, send, check идут по порядку. Обрыв после отправки: unknown, пока контроллер не прочитан заново.
 * part и none: контроллер ответил, но оставил прежние числа. reverted: числа пропали после переподключения.
 */
export type Stage = 'read' | 'send' | 'check' | 'done' | 'part' | 'none' | 'reverted' | 'unknown' | 'moved' | 'spin' | 'failed';
export type Job = {
  stage: Stage;
  device: { id: string; name: string };
  id: number;
  name: string;
  version: string;
  sent: Settings;
  before: Settings;
  missed: string[];
  extra: string[];
  at: number;
};
const saved = store({ job: null as Job | null }, 'job');
const progress = store({ count: 0 });
export const useJob = () => saved.use((s) => s.job);
export const useProgress = () => progress.use((s) => s.count);
export const jobNow = () => saved.get().job;

const RUNNING: Stage[] = ['read', 'send', 'check'];
export const busy = () => !!saved.get().job && RUNNING.includes(saved.get().job!.stage);
const put = (patch: Partial<Job>) => saved.get().job && saved.set({ job: { ...saved.get().job!, ...patch } });

// Приложение закрыли посреди записи: до отправки ничего не случилось, после неё исход неизвестен
const left = saved.get().job;
if (left && RUNNING.includes(left.stage)) saved.set({ job: left.stage === 'read' ? null : { ...left, stage: 'unknown' } });

/** Шум датчиков на стоящем моторе не должен закрывать запись. */
export const STILL = 60;
class Spin extends Error {}
/** Крутиться не должен ни один контроллер на шине. Молчание того, в кого пишем, тоже останавливает. */
async function still(c: FlipskyClient, can: number | undefined) {
  const { ids } = session();
  for (const id of ids) {
    const to = id === ids[0] ? undefined : id;
    try {
      if (Math.abs(parseTelemetry(await c.ask(CMD.telemetry, to, 600, 2)).erpm) > STILL) throw new Spin('wheel is spinning');
    } catch (e) {
      if (e instanceof Spin || to === can || !(e instanceof ReplyTimeout)) throw e instanceof ReplyTimeout ? new Spin('no reply before writing') : e;
    }
  }
}

/** Пишет черновик активного контроллера. Повтора само приложение не делает. */
export async function write() {
  const tune = tuneOf();
  const { device } = session();
  if (!tune || !device || busy() || !Object.keys(tune.draft).length || tune.r.stops(tune.context)) return;
  const { id, version, draft, now } = tune;
  const was = Object.fromEntries(Object.keys(draft).map((k) => [k, now[k]]));
  saved.set({ job: { stage: 'read', device: { id: device.id, name: device.name }, id, name: nameOf(id), version, sent: draft, before: was, missed: [], extra: [], at: Date.now() } });
  progress.set({ count: 0 });
  note(`write to ${id}: ${JSON.stringify(draft)}, was ${JSON.stringify(was)}`);
  try {
    const done = await quietly(id, (client, can) =>
      writeChecked({
        client, table: tables[version], can, sent: draft, was,
        stopped: () => still(client, can),
        sending: async (before) => void put({ stage: 'send', before }),
        checking: () => void put({ stage: 'check' }),
        seen: (count) => progress.set({ count }),
      }));
    putSettings(id, done.values);
    finish(done);
  } catch (e) {
    note(`write ${(e as Error).message}`);
    const stage = saved.get().job!.stage;
    if (e instanceof Moved) {
      putSettings(id, e.values);
      put({ stage: 'moved' });
    } else put({ stage: stage !== 'read' ? 'unknown' : e instanceof Spin ? 'spin' : 'failed' });
    buzz([0, 80, 80, 80]);
  }
}

function finish({ missed, extra }: Pick<Checked, 'missed' | 'extra'>) {
  const { sent } = saved.get().job!;
  const all = Object.keys(sent).length;
  const stage = !missed.length ? 'done' : missed.length === all ? 'none' : 'part';
  note(`write ${stage}, kept old: ${missed.join(' ') || '-'}, changed on its own: ${extra.join(' ') || '-'}`);
  put({ stage, missed, extra });
  buzz(stage === 'done' ? 60 : [0, 80, 80, 80]);
}

const mine = (job: Job, id: number) => session().device?.id === job.device.id && (id === job.id || id === job.sent.ftesc_id);
// Контроллер прочитан заново: решаем судьбу прерванной записи и ловим настройки, которые не пережили выключение
onRead((id, values) => {
  const job = saved.get().job;
  if (!job || !mine(job, id)) return;
  const now = check(job.sent, job.before, values);
  if (job.stage === 'unknown') finish(now);
  else if (job.stage === 'done' && now.missed.length) {
    note(`after reconnect old values are back: ${now.missed.join(' ')}`);
    put({ stage: 'reverted', missed: now.missed });
    edit(Object.fromEntries(now.missed.map((k) => [k, job.sent[k]])), id);
  }
});

/** Прерванную запись проверяет чтение: если связи нет, сначала подключаемся. */
export function verify() {
  const job = saved.get().job!;
  const { phase, device, active } = session();
  if (device?.id !== job.device.id) return void connect({ ...job.device, rssi: 0, kind: 'flipsky' });
  if (phase === 'lost') return connectNow();
  if (phase === 'ready' && mine(job, active)) void readAgain();
}
export const closeJob = () => !busy() && jobNow()?.stage !== 'unknown' && saved.set({ job: null });

/** Прежние числа кладём в черновик: сравнение и запись обычные. */
export const putBack = () => {
  const job = saved.get().job!;
  replace(Object.fromEntries(Object.keys(job.sent).map((k) => [k, job.before[k]])));
};

/** Что из последней записи можно повторить на контроллере id. */
export function repeatable(id: number) {
  const job = saved.get().job;
  const to = tuneOf(id);
  if (!job || !to || id === job.id) return null;
  return to.r.carry(job.sent, to.now, rulesFor(job.version).at);
}
/** Что не перенеслось: показывает сравнение. */
export const skipped = store({ id: 0, names: [] as string[] });

/** Обновление не ставим посреди записи и на ходу. */
export const riding = () => Object.values(session().all).some((x) => x.live && Date.now() - x.at < 3000 && Math.abs(x.live.erpm) > STILL);
