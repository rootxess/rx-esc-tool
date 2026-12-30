import Constants from 'expo-constants';
import { useSyncExternalStore } from 'react';
import { Platform, Vibration } from 'react-native';
import fardriverJson from '../data/fardriver.json';
import paramsJson from '../data/flipsky-1.7.json';
import wireJson from '../data/flipsky-1.7-wire.json';
import olderJson from '../data/flipsky-older.json';
import * as ble from './ble';
import type { Found, Link } from './ble';
import { t } from './i18n';
import { phone } from './phone';
import { prefs } from './prefs';
import { FardriverClient, FardriverTable, type FardriverAbout, type FardriverLive, type FardriverRow } from './protocol/fardriver';
import { CMD, FlipskyClient, parseTelemetry, parseThrottle, parseVersion, ReplyTimeout, type Telemetry, type Throttle } from './protocol/flipsky';
import type { Param, Settings, SettingsTable, Wire } from './protocol/settings';
import { buildTables, type Older } from './protocol/tables';
import { readBlocks, valuesOf } from './protocol/write';
import { tidy } from './tune/rules';

/** Настройки FTESC открываем только на этих прошивках. */
export const ftesc = buildTables(paramsJson as Param[], wireJson as unknown as Wire, olderJson as unknown as Older);
/** У FarDriver таблица одна на все прошивки. */
export const FD = 'fd';
const fardriver = new FardriverTable(fardriverJson as FardriverRow[]);
export const tables: Record<string, Pick<SettingsTable, 'params' | 'fit' | 'outside'>> = { ...ftesc, [FD]: fardriver };
const SCAN_MS = 10_000;
/** Android молча не выполняет больше пяти поисков за 30 секунд. */
const SCANS = { max: 5, per: 30_000 };
const POLL_MS = 100;
const RETRY_MS = [500, 1000, 2000, 4000, 8000];
/** Столько точек хранит график: 24 секунды по 10 в секунду. */
export const HISTORY = 240;

export type Gate = 'wait' | 'ask' | 'never' | 'off' | 'unsupported' | 'ok';
export type Phase = 'idle' | 'scan' | 'connecting' | 'reading' | 'ready' | 'lost' | 'failed' | 'alien';
/** version: ключ в tables. unknown: прошивки нет в таблицах. bad: блок лежит иначе. silent: настройки не пришли. */
export type ReadResult = { version: string } & ({ kind: 'ok'; values: Settings; outside: string[] } | { kind: 'unknown' | 'bad' | 'silent' });
/** Общее для всех контроллеров. Чего контроллер не передаёт, того здесь нет, и на экране тоже. */
export type Live = Omit<Telemetry, 'duty' | 'load' | 'angle' | 'tMotor'> & Partial<Pick<Telemetry, 'duty' | 'load' | 'angle' | 'tMotor'>> & {
  /** Заряд, %. */
  charge?: number;
  /** Все ошибки сразу, если контроллер шлёт их вместе. В fault лежит первая. */
  faults?: number[];
};
/** Последний ответ каждого контроллера на шине. missed: сколько раз подряд он промолчал. */
export type Seen = { live: Live | null; at: number; missed: number };
export type Alarm = { id: number; live: Live };
type State = {
  gate: Gate;
  phase: Phase;
  devices: Found[];
  scanned: boolean;
  scanFrom: number;
  device: Found | null;
  kind: ble.Kind;
  version: { model: string; firmware: string } | null;
  /** По нему храним черновик, имена и копии. У FarDriver адрес новый при каждом включении, поэтому берём серийный номер. */
  key: string;
  about: FardriverAbout | null;
  ids: number[];
  /** Номер на CAN, чьи числа на экране. Первый в ids подключён по Bluetooth. */
  active: number;
  reads: Record<number, ReadResult>;
  all: Record<number, Seen>;
  alarm: Alarm | null;
  readCount: number;
  readAll: number;
  live: Live | null;
  liveAt: number;
  history: Live[];
  stats: { replies: number; lost: number; drops: number; slowest: number };
};

const clean = { kind: 'flipsky' as ble.Kind, version: null, key: '', about: null, readAll: 0, ids: [], active: 0, reads: {}, all: {}, alarm: null, readCount: 0, live: null, liveAt: 0, history: [] };
let state: State = {
  gate: 'wait', phase: 'idle', devices: [], scanned: false, scanFrom: 0, device: null, ...clean,
  stats: { replies: 0, lost: 0, drops: 0, slowest: 0 },
};
const listeners = new Set<() => void>();
function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  listeners.forEach((f) => f());
}
const subscribe = (f: () => void) => (listeners.add(f), () => void listeners.delete(f));
export const session = () => state;
export const useSession = <T>(pick: (s: State) => T): T => useSyncExternalStore(subscribe, () => pick(state));

const lines: string[] = [];
const t0 = Date.now();
function log(line: string) {
  lines.push(`${((Date.now() - t0) / 1000).toFixed(3)} ${line}`);
  if (lines.length > 4000) lines.splice(0, 1000);
}
/** Для команд, которые идут мимо session: запись, обновление. */
export const note = (line: string) => log(`# ${line}`);
/** FarDriver присылает серийный номер вместе с настройками, и он остаётся в журнале. */
export const serialInLog = () => lines.some((l) => l.includes('< aa '));
export async function shareLog() {
  const { version, stats, reads } = state;
  const os = Platform.constants as { Manufacturer?: string; Model?: string; Release?: string };
  const esc = version ? `${version.model} ${version.firmware}` : 'unknown';
  const settings = Object.entries(reads).map(([id, x]) => `settings ${id}: ${x.version} ${x.kind} ${x.kind === 'ok' ? x.outside.join(' ') : ''}`);
  const screens = phone.screens();
  const head = [`RX ESC ${Constants.expoConfig?.version}, build ${screens.apk}, screens ${screens.running}`, `phone: ${os.Manufacturer} ${os.Model}, Android ${os.Release}`, `controller: ${esc}`, JSON.stringify(stats), ...settings];
  const when = new Date().toISOString().slice(0, 16).replace(/\D/g, '');
  const name = `rx-esc-${esc}-${when}.txt`.replace(/[^\w.-]+/g, '-');
  try {
    await phone.share(name, [...head, ...lines].join('\n'));
    return true;
  } catch (e) {
    note(`share ${(e as Error).message}`);
    return false;
  }
}

// Доступ и питание Bluetooth
let power: { remove(): void } | null = null;
export async function init() {
  if (!(await ble.hasPermission())) return set({ gate: 'ask' });
  if (power) return;
  ble.onSwiped(() => void leave());
  power = ble.watchState((s) => {
    log(`# bluetooth ${s}`);
    if (s === 'on') {
      const first = state.gate !== 'ok';
      set({ gate: 'ok' });
      if (first && state.phase === 'idle') {
        const { auto, last } = prefs.get();
        if (auto && last) wanted = last;
        void scan();
      }
    } else if (s === 'off') {
      void leave();
      set({ gate: 'off', devices: [], scanned: false });
    } else set({ gate: 'unsupported' });
  });
}
export async function allow() {
  const r = await ble.askPermission();
  if (r === 'granted') await init();
  else set({ gate: r === 'never' ? 'never' : 'ask' });
}
export const turnOn = () => ble.turnOn().catch((e) => log(`# enable ${e.message}`));

// Поиск
/** Прошлый контроллер: один раз за запуск подключаемся к нему сами, как только он нашёлся. */
let wanted: { id: string; name: string } | null = null;
/** Адрес FarDriver каждый раз новый, его узнаём по имени. */
const isIt = (d: Found, who: { id: string; name: string }) => d.id === who.id || (d.kind === 'fardriver' && d.name === who.name);
const starts: number[] = [];
let scanTimer: ReturnType<typeof setTimeout> | undefined;
const nextScanAt = () => (starts.length < SCANS.max ? 0 : starts[starts.length - SCANS.max] + SCANS.per);
export async function scan() {
  if (state.gate !== 'ok' || Date.now() < nextScanAt()) return;
  starts.push(Date.now());
  set({ phase: 'scan', devices: [], scanned: false, device: null });
  clearTimeout(scanTimer);
  scanTimer = setTimeout(endScan, SCAN_MS);
  try {
    await ble.startScan(
      (d) => {
        const had = state.devices.findIndex((x) => x.id === d.id);
        const devices = had < 0 ? [...state.devices, d] : state.devices.map((x, i) => (i === had ? d : x));
        set({ devices });
        if (wanted && isIt(d, wanted)) void connect(d);
      },
      (e) => (log(`# scan ${e.message}`), endScan()),
    );
  } catch (e) {
    log(`# scan ${(e as Error).message}`);
    endScan();
  }
}
function endScan() {
  clearTimeout(scanTimer);
  void ble.stopScan();
  if (state.phase === 'scan') set({ phase: 'idle', scanned: true, scanFrom: nextScanAt() });
}

// Связь
let link: Link | null = null;
let client: FlipskyClient | null = null;
let far: FardriverClient | null = null;
function unlink() {
  client?.stop();
  far?.stop();
  link = client = far = null;
}
/** Каждое подключение и отключение меняет номер: старые циклы видят чужой и выходят. */
let run = 0;
/** Связь уже была поднята: при обрыве подключаемся снова, а не показываем ошибку. */
let established = false;
/** Android путает два подключения к одному адресу, поэтому новое ждёт конца прежнего. */
let opening: Promise<unknown> = Promise.resolve();
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function connect(device: Found) {
  wanted = null;
  endScan();
  const me = ++run;
  await link?.close();
  if (me !== run) return;
  established = false;
  set({ phase: 'connecting', device, ...clean, stats: { replies: 0, lost: 0, drops: 0, slowest: 0 } });
  log(`# connect ${device.name} rssi ${device.rssi}`);
  ble.hold(device.name, t.linkNote).catch((e) => log(`# hold ${e.message}`));
  try {
    await attach(me, device);
  } catch (e) {
    await giveUp(me, e);
  }
}

async function giveUp(me: number, e: unknown) {
  log(`# failed ${(e as Error).message}`);
  if (me !== run) return;
  run++;
  await link?.close();
  unlink();
  void ble.release();
  set({ phase: e instanceof ble.Alien ? 'alien' : 'failed' });
}

async function attach(me: number, device: Found) {
  const send = async (b: Uint8Array) => {
    // Команда прежней связи не должна уйти в новую
    if (me !== run || !link) throw new Error('no link');
    await link.send(b);
  };
  const c = new FlipskyClient(send, (line) => {
    // Поток показаний забил бы журнал: из него пишем каждый сотый обмен
    if (/^(< 0[0e]|> (10 .. )?0[0e])\b/.test(line) && state.stats.replies % 100) return;
    log(line);
  });
  const f = new FardriverClient(fardriver, send, log);
  let kind: ble.Kind | null = null;
  const before = opening;
  const mine = (async () => {
    await before;
    if (me !== run) return null;
    const opened = await ble.openLink(device.id, device.kind, (b) => (kind === 'fardriver' ? f : c).onBytes(b), () => void lose(me), log);
    if (me === run) return opened;
    await opened.close();
    return null;
  })();
  opening = mine.catch(() => {});
  const opened = await mine;
  if (!opened) return;
  link = opened;
  kind = opened.kind;
  if (kind === 'fardriver') return attachFar(me, device, f);
  client = c;

  let version: State['version'];
  try {
    version = named(await c.ask(CMD.version));
  } catch (e) {
    if (e instanceof ReplyTimeout && me === run) throw new ble.Alien('no version reply');
    throw e;
  }
  if (me !== run) return;
  const list = await c.ask(CMD.canList).catch(() => null);
  const self = parseTelemetry(await c.ask(CMD.telemetry));
  if (me !== run) return;
  const others = list ? [...list.slice(1)].filter((n) => n !== self.id) : [];
  const ids = [self.id, ...others];
  const active = ids.includes(state.active) ? state.active : self.id;
  const now = Date.now();
  set({ kind, key: device.id, version, ids, active, all: { ...state.all, [self.id]: { live: self, at: now, missed: 0 } }, ...(active === self.id ? { live: self, liveAt: now } : {}) });
  const again = !!state.reads[active];
  if (!again) await readSettings(me, active);
  if (me !== run) return;
  established = true;
  prefs.set({ last: { id: device.id, name: device.name } });
  set({ phase: 'ready' });
  void poll(me);
  // После обрыва читаем заново: питание могли выключать. Настройки соседей нужны для общего тока, повтора и приборов
  for (const id of ids) if (me === run && (again || id !== active)) await readSettings(me, id).catch((e) => log(`# settings ${id} ${e.message}`));
}
const named = (reply: Uint8Array) => {
  const v = parseVersion(reply);
  return { model: v.model, firmware: `${v.major}.${v.minor}` };
};

/** Столько ждём первый верный кадр и полный набор настроек. Номера на шине у FarDriver нет, в списках он первый. */
const FAR = { first: 6000, all: 15_000, id: 1 };
async function until(me: number, ms: number, ok: () => boolean, step: () => void = () => {}) {
  for (const end = Date.now() + ms; me === run && Date.now() < end; await pause(50)) {
    if (ok()) return true;
    step();
  }
  return ok();
}
/** FarDriver шлёт всё сам по кругу. Узнаём его по верным данным, настройки собираем из потока. */
async function attachFar(me: number, device: Found, f: FardriverClient) {
  far = f;
  f.start();
  if (!(await until(me, FAR.first, () => f.liveAt > 0)) && me === run) throw new ble.Alien('no valid frames');
  if (me !== run) return;
  const again = !!state.reads[FAR.id];
  set({ kind: 'fardriver', ids: [FAR.id], active: FAR.id, readAll: f.need, ...(again ? {} : { phase: 'reading', version: { model: 'FarDriver', firmware: '' } }) });
  if (!again) {
    if (!(await until(me, FAR.all, () => f.count === f.need, () => f.count !== state.readCount && set({ readCount: f.count }))) && me === run) {
      note(`settings: ${f.count} of ${f.need} parts`);
      set({ key: device.id, reads: { [FAR.id]: { version: FD, kind: 'silent' } } });
    }
    if (me !== run) return;
  }
  established = true;
  prefs.set({ last: { id: device.id, name: device.name } });
  let left = !collect(f, device);
  set({ phase: 'ready' });
  void (async () => {
    for (let at = 0; me === run && far === f; await pause(POLL_MS)) {
      // После обрыва и при потерях настройки приходят позже данных
      if (left) left = !collect(f, device);
      const x = f.live();
      if (x && f.liveAt !== at) got(FAR.id, farLive(x), (at = f.liveAt));
    }
  })();
}
/** Ошибки FarDriver нумеруем с 101: это биты одного слова, а номера с 1 заняты у Flipsky. */
function farLive({ rpm, faults, gear, brake, ...x }: FardriverLive): Live {
  const codes = faults.map((bit) => 101 + bit);
  return { ...x, id: FAR.id, fault: codes[0] ?? 0, faults: codes, erpm: rpm };
}
function collect(f: FardriverClient, device: Found): boolean {
  const values = f.values();
  const about = f.about();
  if (!values || !about) return false;
  set({ about, key: about.serial ?? device.id, version: { model: about.model ?? 'FarDriver', firmware: about.firmware ?? '' } });
  set({ reads: { [FAR.id]: { version: FD, kind: 'ok', values, outside: fardriver.outside(values) } } });
  readHooks.forEach((h) => h(FAR.id, values));
  return true;
}
const readHooks: ((id: number, values: Settings) => void)[] = [];
/** Настройки контроллера прочитаны при подключении или заново. */
export const onRead = (f: (typeof readHooks)[number]) => void readHooks.push(f);
const sampleHooks: ((id: number, live: Live, at: number) => void)[] = [];
export const onSample = (f: (typeof sampleHooks)[number]) => void sampleHooks.push(f);

/** Первый в списке подключён по Bluetooth, остальные отвечают через него по CAN. */
const target = (id: number) => (id === state.ids[0] ? undefined : id);
/** Пока идёт запись, показания не спрашиваем. */
let quiet = 0;
/** Вольты ручек. null: контроллер не ответил. */
export const throttle = (): Promise<Throttle | null> =>
  client && state.phase === 'ready' && !quiet ? client.ask(CMD.adc, target(state.active), 600, 1).then(parseThrottle, () => null) : Promise.resolve(null);
export async function quietly<T>(id: number, work: (c: { ft: FlipskyClient | null; fd: FardriverClient | null }, can: number | undefined) => Promise<T>): Promise<T> {
  if (!(client || far) || state.phase !== 'ready' || !state.ids.includes(id)) throw new Error('no link');
  quiet++;
  try {
    return await work({ ft: client, fd: far }, target(id));
  } finally {
    quiet--;
  }
}
/** Свежие числа после записи или сверки. Номер на CAN мог смениться вместе с ними. */
export function putSettings(id: number, values: Settings) {
  const old = state.reads[id];
  const now = old.version !== FD && values.ftesc_id && state.ids.includes(id) ? values.ftesc_id : id;
  const move = <T,>(all: Record<number, T>) => (now === id ? all : Object.fromEntries(Object.entries(all).map(([k, v]) => [Number(k) === id ? now : k, v])) as Record<number, T>);
  const read: ReadResult = { version: old.version, kind: 'ok', values: tidy(values), outside: tables[old.version].outside(values) };
  set({ reads: { ...move(state.reads), [now]: read }, all: move(state.all), ids: state.ids.map((x) => (x === id ? now : x)), active: state.active === id ? now : state.active });
}

async function readSettings(me: number, id: number) {
  const c = client!;
  const can = target(id);
  const done = (read: ReadResult) => me === run && set({ reads: { ...state.reads, [id]: read } });
  if (id === state.active) set({ readCount: 0, readAll: 0, ...(established ? {} : { phase: 'reading' as const }) });
  const v = can === undefined ? state.version! : await c.ask(CMD.version, can).then(named).catch(() => null);
  if (!v) return state.reads[id] || !link ? undefined : done({ version: '?', kind: 'silent' });
  const version = v.firmware;
  const table = ftesc[version];
  if (!table) {
    // Маркер и длина блока в журнале покажут, какая таблица нужна этой прошивке
    for (const code of [CMD.motorSettings, CMD.controlSettings]) await c.ask(code, can, 2500, 1).catch(() => {});
    return done({ version, kind: 'unknown' });
  }
  if (id === state.active) set({ readAll: table.params.length });
  try {
    const values = valuesOf(table, await readBlocks(c, table, can, (n) => me === run && id === state.active && set({ readCount: n })));
    done({ version, kind: 'ok', values: tidy(values), outside: table.outside(values) });
    if (me === run) readHooks.forEach((f) => f(id, values));
  } catch (e) {
    log(`# settings ${id} ${(e as Error).message}`);
    if (me !== run) return;
    if (e instanceof ReplyTimeout) state.reads[id] || done({ version, kind: 'silent' });
    // Чужая таблица или обрыв: обрыв разберёт lose()
    else if (link) done({ version, kind: 'bad' });
    else throw e;
  }
}
export async function readAgain() {
  const [f, device] = [far, state.device];
  if (f && device) return void (await until(run, FAR.all, () => collect(f, device)));
  const { [state.active]: _, ...reads } = state.reads;
  set({ reads });
  await readSettings(run, state.active).catch((e) => log(`# read again ${e.message}`));
}

/** Приборы показывают все контроллеры сразу, остальным экранам хватает редких ответов соседей. */
let everyone = false;
export const watchAll = (on: boolean) => void (everyone = on);

function got(id: number, live: Live, now: number, took = 0) {
  const { stats } = state;
  const codes = (x?: Live | null) => x?.faults ?? (x?.fault ? [x.fault] : []);
  const was = codes(state.all[id]?.live);
  const fresh = codes(live).find((x) => !was.includes(x));
  const patch: Partial<State> = { all: { ...state.all, [id]: { live, at: now, missed: 0 } } };
  if (id === state.active) Object.assign(patch, { live, liveAt: now, history: [...state.history.slice(1 - HISTORY), live] });
  if (fresh) {
    patch.alarm = { id, live: { ...live, fault: fresh } };
    log(`# fault ${fresh} from ${id}`);
    buzz([0, 300, 150, 300]);
  }
  set({ ...patch, stats: { ...stats, replies: stats.replies + 1, slowest: Math.max(stats.slowest, took) } });
  sampleHooks.forEach((f) => f(id, live, now));
}
async function sample(me: number, id: number) {
  const at = Date.now();
  const had = state.all[id];
  try {
    const live = parseTelemetry(await client!.ask(CMD.telemetry, target(id), 600, 1));
    const now = Date.now();
    if (me !== run) return;
    got(id, live, now, now - at);
  } catch (e) {
    if (me !== run) return;
    if (!(e instanceof ReplyTimeout)) return log(`# poll ${(e as Error).message}`);
    set({ all: { ...state.all, [id]: { live: had?.live ?? null, at: had?.at ?? 0, missed: (had?.missed ?? 0) + 1 } }, stats: { ...state.stats, lost: state.stats.lost + 1 } });
  }
}
export const hush = () => set({ alarm: null });
export const buzz = (pattern: number | number[]) => prefs.get().buzz && Vibration.vibrate(pattern);

/** Столько молчаний подряд, и контроллер считаем пропавшим с шины. */
export const GONE = 3;
async function poll(me: number) {
  for (let n = 0; me === run && client; n++) {
    if (quiet) {
      await pause(50);
      continue;
    }
    const at = Date.now();
    await sample(me, state.active);
    const others = state.ids.filter((id) => id !== state.active);
    if (others.length && (everyone || n % 10 === 0) && me === run && !quiet) {
      const id = others[Math.floor(everyone ? n : n / 10) % others.length];
      // Молчащий задерживал бы остальных: его спрашиваем редко
      if ((state.all[id]?.missed ?? 0) < GONE || n % 30 < others.length) await sample(me, id);
    }
    await pause(Math.max(10, POLL_MS - (Date.now() - at)));
  }
}

/** Обрыв: последние числа остаются, приложение подключается само, пока человек не отключится. */
async function lose(old: number) {
  if (old !== run) return;
  if (!established) return void giveUp(old, new Error('dropped while connecting'));
  unlink();
  set({ phase: 'lost', stats: { ...state.stats, drops: state.stats.drops + 1 } });
  await reconnect(++run);
}
/** После включения у FarDriver новый адрес: ищем его в эфире снова. */
const SEEK_MS = 5000;
async function seek(who: Found): Promise<Found | null> {
  if (Date.now() < nextScanAt()) return null;
  starts.push(Date.now());
  const found: Found[] = [];
  await ble.startScan((d) => void (isIt(d, who) && found.push(d)), (e) => log(`# scan ${e.message}`));
  for (const end = Date.now() + SEEK_MS; !found.length && Date.now() < end; ) await pause(100);
  await ble.stopScan();
  return found[0] ?? null;
}
async function reconnect(me: number) {
  for (let n = 0; ; n++) {
    await pause(RETRY_MS[Math.min(n, RETRY_MS.length - 1)]);
    if (me !== run || !state.device) return;
    try {
      log(`# reconnect ${n + 1}`);
      if (state.kind === 'fardriver' && n) {
        const found = await seek(state.device);
        if (me !== run) return;
        if (!found) continue;
        set({ device: found });
      }
      return await attach(me, state.device);
    } catch (e) {
      log(`# reconnect failed ${(e as Error).message}`);
      if (me !== run) return;
      await link?.close();
      unlink();
    }
  }
}
export function connectNow() {
  if (state.phase === 'lost') void reconnect(++run);
}

export async function choose(id: number) {
  if (id === state.active || !state.ids.includes(id)) return;
  const seen = state.all[id];
  set({ active: id, live: seen?.live ?? null, liveAt: seen?.at ?? 0, history: [] });
  if (state.phase !== 'ready' || state.reads[id]) return;
  await readSettings(run, id).catch((e) => log(`# choose ${e.message}`));
}

export async function leave() {
  run++;
  wanted = null;
  endScan();
  const linked = state.device !== null;
  unlink();
  established = false;
  set({ phase: 'idle', device: null, ...clean });
  if (!linked) return;
  void ble.release();
  await ble.closeLink();
}
/** Со страницы ошибки: список найденных остаётся. */
export const toList = () => void leave();
export const retry = () => state.device && void connect(state.device);
