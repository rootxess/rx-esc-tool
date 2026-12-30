import Constants from 'expo-constants';
import { useSyncExternalStore } from 'react';
import { Platform, Vibration } from 'react-native';
import paramsJson from '../data/flipsky-1.7.json';
import wireJson from '../data/flipsky-1.7-wire.json';
import olderJson from '../data/flipsky-older.json';
import * as ble from './ble';
import type { Found, Link } from './ble';
import { t } from './i18n';
import { phone } from './phone';
import { prefs } from './prefs';
import { CMD, FlipskyClient, parseTelemetry, parseThrottle, parseVersion, ReplyTimeout, type Telemetry, type Throttle, type Version } from './protocol/flipsky';
import type { Param, Settings, Wire } from './protocol/settings';
import { buildTables, type Older } from './protocol/tables';
import { readBlocks, valuesOf } from './protocol/write';
import { tidy } from './tune/rules';

/** Настройки открываем только на этих прошивках. */
export const tables = buildTables(paramsJson as Param[], wireJson as unknown as Wire, olderJson as unknown as Older);
const SCAN_MS = 10_000;
/** Android молча не выполняет больше пяти поисков за 30 секунд. */
const SCANS = { max: 5, per: 30_000 };
const POLL_MS = 100;
const RETRY_MS = [500, 1000, 2000, 4000, 8000];
/** Столько точек хранит график: 24 секунды по 10 в секунду. */
export const HISTORY = 240;

export type Gate = 'wait' | 'ask' | 'never' | 'off' | 'unsupported' | 'ok';
export type Phase = 'idle' | 'scan' | 'connecting' | 'reading' | 'ready' | 'lost' | 'failed' | 'alien';
/** unknown: прошивки нет в таблицах. bad: блок лежит иначе. silent: на чтение настроек не ответил. */
export type ReadResult = { version: string } & ({ kind: 'ok'; values: Settings; outside: string[] } | { kind: 'unknown' | 'bad' | 'silent' });
/** Последний ответ каждого контроллера на шине. missed: сколько раз подряд он промолчал. */
/** Общее для всех контроллеров. Чего контроллер не передаёт, того здесь нет, и на экране тоже. */
export type Live = Omit<Telemetry, 'duty' | 'load' | 'angle'> & Partial<Pick<Telemetry, 'duty' | 'load' | 'angle'>> & { gear?: string };
export type Seen = { live: Live | null; at: number; missed: number };
export type Alarm = { id: number; live: Live };
type State = {
  gate: Gate;
  phase: Phase;
  devices: Found[];
  scanned: boolean;
  scanFrom: number;
  device: Found | null;
  version: Version | null;
  ids: number[];
  /** Номер на CAN, чьи числа на экране. Первый в ids подключён по Bluetooth. */
  active: number;
  reads: Record<number, ReadResult>;
  all: Record<number, Seen>;
  alarm: Alarm | null;
  readCount: number;
  live: Live | null;
  liveAt: number;
  history: Live[];
  stats: { replies: number; lost: number; drops: number; slowest: number };
};

const clean = { version: null, ids: [], active: 0, reads: {}, all: {}, alarm: null, readCount: 0, live: null, liveAt: 0, history: [] };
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
  if (lines.length > 1500) lines.splice(0, 300);
}
/** Для команд, которые идут мимо session: запись, обновление. */
export const note = (line: string) => log(`# ${line}`);
export async function shareLog() {
  const { version, stats, reads } = state;
  const os = Platform.constants as { Manufacturer?: string; Model?: string; Release?: string };
  const esc = version ? `${version.model} ${version.major}.${version.minor}` : 'unknown';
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
        if (auto && last) wanted = last.id;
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
let wanted = '';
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
        if (d.id === wanted) void connect(d);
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
/** Каждое подключение и отключение меняет номер: старые циклы видят чужой и выходят. */
let run = 0;
/** Связь уже была поднята: при обрыве подключаемся снова, а не показываем ошибку. */
let established = false;
/** Android путает два подключения к одному адресу, поэтому новое ждёт конца прежнего. */
let opening: Promise<unknown> = Promise.resolve();
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function connect(device: Found) {
  wanted = '';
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
  link = client = null;
  void ble.release();
  set({ phase: e instanceof ble.NotFlipsky ? 'alien' : 'failed' });
}

async function attach(me: number, device: Found) {
  const c = new FlipskyClient(async (b) => {
    // Команда прежней связи не должна уйти в новую
    if (me !== run || !link) throw new Error('no link');
    await link.send(b);
  }, (line) => {
    // Поток показаний забил бы журнал: из него пишем каждый сотый обмен
    if (/^[<>] 00/.test(line) && state.stats.replies % 100) return;
    log(line);
  });
  const before = opening;
  const mine = (async () => {
    await before;
    if (me !== run) return null;
    const opened = await ble.openLink(device.id, (b) => c.onBytes(b), () => void lose(me), log);
    if (me === run) return opened;
    await opened.close();
    return null;
  })();
  opening = mine.catch(() => {});
  const opened = await mine;
  if (!opened) return;
  link = opened;
  client = c;

  let version: Version;
  try {
    version = parseVersion(await c.ask(CMD.version));
  } catch (e) {
    if (e instanceof ReplyTimeout && me === run) throw new ble.NotFlipsky('no version reply');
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
  set({ version, ids, active, all: { ...state.all, [self.id]: { live: self, at: now, missed: 0 } }, ...(active === self.id ? { live: self, liveAt: now } : {}) });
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
export async function quietly<T>(id: number, work: (c: FlipskyClient, can: number | undefined) => Promise<T>): Promise<T> {
  if (!client || state.phase !== 'ready' || !state.ids.includes(id)) throw new Error('no link');
  quiet++;
  try {
    return await work(client, target(id));
  } finally {
    quiet--;
  }
}
/** Свежие числа после записи или сверки. Номер на CAN мог смениться вместе с ними. */
export function putSettings(id: number, values: Settings) {
  const old = state.reads[id];
  const now = values.ftesc_id && state.ids.includes(id) ? values.ftesc_id : id;
  const move = <T,>(all: Record<number, T>) => (now === id ? all : Object.fromEntries(Object.entries(all).map(([k, v]) => [Number(k) === id ? now : k, v])) as Record<number, T>);
  const read: ReadResult = { version: old.version, kind: 'ok', values: tidy(values), outside: tables[old.version].outside(values) };
  set({ reads: { ...move(state.reads), [now]: read }, all: move(state.all), ids: state.ids.map((x) => (x === id ? now : x)), active: state.active === id ? now : state.active });
}

async function readSettings(me: number, id: number) {
  const c = client!;
  const can = target(id);
  const done = (read: ReadResult) => me === run && set({ reads: { ...state.reads, [id]: read } });
  if (id === state.active) set({ readCount: 0, ...(established ? {} : { phase: 'reading' as const }) });
  const v = can === undefined ? state.version! : await c.ask(CMD.version, can).then(parseVersion).catch(() => null);
  if (!v) return state.reads[id] || !link ? undefined : done({ version: '?', kind: 'silent' });
  const version = `${v.major}.${v.minor}`;
  const table = tables[version];
  if (!table) {
    // Маркер и длина блока в журнале покажут, какая таблица нужна этой прошивке
    for (const code of [CMD.motorSettings, CMD.controlSettings]) await c.ask(code, can, 2500, 1).catch(() => {});
    return done({ version, kind: 'unknown' });
  }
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
  const { [state.active]: _, ...reads } = state.reads;
  set({ reads });
  await readSettings(run, state.active).catch((e) => log(`# read again ${e.message}`));
}

/** Приборы показывают все контроллеры сразу, остальным экранам хватает редких ответов соседей. */
let everyone = false;
export const watchAll = (on: boolean) => void (everyone = on);

async function sample(me: number, id: number) {
  const at = Date.now();
  const had = state.all[id];
  try {
    const live = parseTelemetry(await client!.ask(CMD.telemetry, target(id), 600, 1));
    const now = Date.now();
    if (me !== run) return;
    const { stats } = state;
    const patch: Partial<State> = { all: { ...state.all, [id]: { live, at: now, missed: 0 } } };
    if (id === state.active) Object.assign(patch, { live, liveAt: now, history: [...state.history.slice(1 - HISTORY), live] });
    if (live.fault && live.fault !== had?.live?.fault) {
      patch.alarm = { id, live };
      log(`# fault ${live.fault} from ${id}`);
      buzz([0, 300, 150, 300]);
    }
    set({ ...patch, stats: { ...stats, replies: stats.replies + 1, slowest: Math.max(stats.slowest, now - at) } });
    sampleHooks.forEach((f) => f(id, live, now));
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
  link = client = null;
  set({ phase: 'lost', stats: { ...state.stats, drops: state.stats.drops + 1 } });
  await reconnect(++run);
}
async function reconnect(me: number) {
  for (let n = 0; ; n++) {
    await pause(RETRY_MS[Math.min(n, RETRY_MS.length - 1)]);
    if (me !== run || !state.device) return;
    try {
      log(`# reconnect ${n + 1}`);
      return await attach(me, state.device);
    } catch (e) {
      log(`# reconnect failed ${(e as Error).message}`);
      if (me !== run) return;
      await link?.close();
      link = client = null;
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
  wanted = '';
  endScan();
  const linked = state.device !== null;
  link = client = null;
  established = false;
  set({ phase: 'idle', device: null, ...clean });
  if (!linked) return;
  void ble.release();
  await ble.closeLink();
}
/** Со страницы ошибки: список найденных остаётся. */
export const toList = () => void leave();
export const retry = () => state.device && void connect(state.device);
