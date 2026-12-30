import { store } from '../phone';
import { CMD, parseTelemetry, ReplyTimeout, type FlipskyClient } from '../protocol/flipsky';
import type { Settings } from '../protocol/settings';
import { check, differs, Moved, writeChecked, type Checked } from '../protocol/write';
import type { Found } from '../ble';
import type { FardriverClient } from '../protocol/fardriver';
import { buzz, connect, connectNow, ftesc, note, onRead, putSettings, quietly, readAgain, session } from '../session';
import { edit, nameOf, replace, rulesFor, tuneOf } from './index';

/**
 * read, send, check идут по порядку. Обрыв после отправки: unknown, пока контроллер не прочитан заново.
 * part и none: контроллер ответил, но оставил прежние числа. reverted: числа пропали после переподключения.
 * temp: FarDriver принял числа, но связь пропала до команды сохранения, и без питания он их забудет.
 */
export type Stage = 'read' | 'send' | 'check' | 'done' | 'temp' | 'part' | 'none' | 'reverted' | 'unknown' | 'moved' | 'spin' | 'failed';
export type Job = {
  stage: Stage;
  /** key: по чему узнаём контроллер. Адрес у FarDriver меняется, серийный номер нет. */
  device: Pick<Found, 'id' | 'name' | 'kind'> & { key: string };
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

/** Шум датчиков на стоящем моторе не должен закрывать запись. У FarDriver это обороты мотора, а не ERPM, там только ноль. */
export const spins = (erpm: number) => Math.abs(erpm) > (session().kind === 'fardriver' ? 0 : 60);
class Spin extends Error {}
/** Крутиться не должен ни один контроллер на шине. Молчание того, в кого пишем, тоже останавливает. */
async function still(c: FlipskyClient, can: number | undefined) {
  const { ids } = session();
  for (const id of ids) {
    const to = id === ids[0] ? undefined : id;
    try {
      if (spins(parseTelemetry(await c.ask(CMD.telemetry, to, 600, 2)).erpm)) throw new Spin('wheel is spinning');
    } catch (e) {
      if (e instanceof Spin || to === can || !(e instanceof ReplyTimeout)) throw e instanceof ReplyTimeout ? new Spin('no reply before writing') : e;
    }
  }
}

const FRESH_MS = 1000;
/** FarDriver шлёт данные сам: старым числам не верим. */
async function stands(f: FardriverClient) {
  const x = f.live();
  if (!x || Date.now() - f.liveAt > FRESH_MS || spins(x.rpm)) throw new Spin('wheel is spinning or data is old');
}

/** Пишет черновик активного контроллера. Повтора само приложение не делает. */
export async function write() {
  const tune = tuneOf();
  const { device, key } = session();
  if (!tune || !device || busy() || !Object.keys(tune.draft).length || tune.r.stops(tune.context).length) return;
  const { id, version, draft, now } = tune;
  const was = Object.fromEntries(Object.keys(draft).map((k) => [k, now[k]]));
  saved.set({ job: { stage: 'read', device: { id: device.id, name: device.name, kind: device.kind, key }, id, name: nameOf(id), version, sent: draft, before: was, missed: [], extra: [], at: Date.now() } });
  progress.set({ count: 0 });
  note(`write to ${id}: ${JSON.stringify(draft)}, was ${JSON.stringify(was)}`);
  try {
    const steps = {
      sent: draft, was,
      sending: async (before: Settings) => void put({ stage: 'send', before }),
      checking: () => void put({ stage: 'check' }),
      seen: (count: number) => progress.set({ count }),
    };
    const done = await quietly(id, async ({ ft, fd }, can): Promise<Checked & { saved?: boolean }> =>
      fd ? fd.write({ ...steps, stopped: () => stands(fd) }) : writeChecked({ ...steps, client: ft!, table: ftesc[version], can, stopped: () => still(ft!, can) }));
    putSettings(id, done.values);
    finish(done, done.saved);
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

/** Числа в контроллере те, что отправили, но в память их ещё не сохраняли. */
export async function keep() {
  const { id, sent } = saved.get().job!;
  try {
    const done = await quietly(id, ({ fd }) => fd!.save(sent, () => stands(fd!)));
    putSettings(id, done.values);
    finish(done, done.saved);
  } catch (e) {
    note(`save ${(e as Error).message}`);
    return e instanceof Spin ? 'spin' : 'link';
  }
}

/** saved: FarDriver хранит принятое только после отдельной команды. FTESC такой команды не требует. */
function finish({ missed, extra }: Pick<Checked, 'missed' | 'extra'>, stored = true) {
  const { id, sent } = saved.get().job!;
  const all = Object.keys(sent).length;
  const stage = !missed.length ? (stored ? 'done' : 'temp') : missed.length === all ? 'none' : 'part';
  note(`write ${stage}, kept old: ${missed.join(' ') || '-'}, changed on its own: ${extra.join(' ') || '-'}`);
  put({ stage, missed, extra });
  // Записанное из черновика убираем, чтобы оно не всплыло, когда числа поменяет другое приложение
  edit({}, sent.ftesc_id ?? id);
  buzz(stage === 'done' ? 60 : [0, 80, 80, 80]);
}

const mine = (job: Job, id: number) => session().key === job.device.key && (id === job.id || id === job.sent.ftesc_id);
// Контроллер прочитан заново: решаем судьбу прерванной записи и ловим настройки, которые не пережили выключение
onRead((id, values) => {
  const job = saved.get().job;
  if (!job || busy() || !mine(job, id)) return;
  const read = session().reads[id];
  // Прошивку сменили: настройки теперь другие, прошлую запись сверять не с чем
  if (read?.kind !== 'ok' || read.version !== job.version) return void saved.set({ job: null });
  const now = check(job.sent, job.before, values);
  if (job.stage === 'unknown') finish(now, session().kind !== 'fardriver');
  // Другое число поставили другой программой, это не потеря
  else if (['done', 'temp'].includes(job.stage) && now.missed.length && !differs(Object.fromEntries(now.missed.map((k) => [k, job.before[k]])), values).length) {
    note(`after reconnect old values are back: ${now.missed.join(' ')}`);
    put({ stage: 'reverted', missed: now.missed });
    edit(Object.fromEntries(now.missed.map((k) => [k, job.sent[k]])), id);
  }
});

/** Прерванную запись проверяет чтение: если связи нет, сначала подключаемся. */
export function verify() {
  const job = saved.get().job!;
  const { phase, key, active } = session();
  if (key !== job.device.key) return void connect({ ...job.device, rssi: 0 });
  if (phase === 'lost') return connectNow();
  if (phase === 'ready' && mine(job, active)) void readAgain();
}
/** Удачную запись помним и дальше: после выключения контроллера её ещё раз сверит чтение. */
export const closeJob = () => !busy() && !['unknown', 'temp', 'done'].includes(jobNow()?.stage ?? '') && saved.set({ job: null });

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
/** Обновление не ставим посреди записи и на ходу. */
export const riding = () => Object.values(session().all).some((x) => x.live && Date.now() - x.at < 3000 && spins(x.live.erpm));
