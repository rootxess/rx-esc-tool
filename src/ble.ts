import { requireNativeModule, type NativeModule } from 'expo';
import { PermissionsAndroid, Platform } from 'react-native';

const uuid = (short: string) => `0000${short}-0000-1000-8000-00805f9b34fb`;
/** Служба, откуда слушать и куда писать. У FarDriver это одна характеристика. */
const PORTS = {
  flipsky: [uuid('fff0'), uuid('fff1'), uuid('fff2')],
  fardriver: [uuid('ffe0'), uuid('ffec'), uuid('ffec')],
} as const;
export type Kind = keyof typeof PORTS;
/** Модуль FTESC-BLE принимает не больше 20 байт за раз. */
const PART = 20;

export type Power = 'on' | 'off' | 'unsupported';
export type Found = { id: string; name: string; rssi: number; kind: Kind | 'unknown' };
export type Link = { kind: Kind; send(bytes: Uint8Array): Promise<void>; close(): Promise<void> };
/** Подключились, но это не FTESC и не FarDriver. */
export class Alien extends Error {}

/** Свой модуль на Kotlin: modules/esc-ble. Связь в нём одна, новая сначала закрывает прежнюю. */
declare class EscBle extends NativeModule<{
  state(e: { state: Power }): void;
  found(e: { id: string; name: string; rssi: number; services: string[] }): void;
  scanFailed(e: { code: number }): void;
  bytes(e: { bytes: Uint8Array }): void;
  lost(e: { status: number }): void;
  swiped(): void;
  log(e: { line: string }): void;
}> {
  state(): Power;
  enable(): Promise<void>;
  startScan(): Promise<void>;
  stopScan(): Promise<void>;
  connect(id: string, service: string, notify: string, write: string): Promise<void>;
  send(bytes: Uint8Array, part: number): Promise<void>;
  disconnect(): Promise<void>;
  hold(title: string, text: string): Promise<void>;
  release(): Promise<void>;
}
const native = requireNativeModule<EscBle>('EscBle');

/** Имя даёт догадку, решает ответ контроллера. */
function kindOf(name: string, services: string[]): Found['kind'] {
  if (/^FTESC/i.test(name) || services.includes(PORTS.flipsky[0])) return 'flipsky';
  if (/^YuanQu/i.test(name) || services.includes(PORTS.fardriver[0])) return 'fardriver';
  return 'unknown';
}

export const needsLocation = Number(Platform.Version) < 31;
const PERMISSIONS = needsLocation
  ? [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION]
  : [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT];

export async function hasPermission() {
  const all = await Promise.all(PERMISSIONS.map((p) => PermissionsAndroid.check(p)));
  return all.every(Boolean);
}

export async function askPermission(): Promise<'granted' | 'denied' | 'never'> {
  const all = Object.values(await PermissionsAndroid.requestMultiple(PERMISSIONS));
  if (all.every((r) => r === 'granted')) return 'granted';
  return all.includes('never_ask_again') ? 'never' : 'denied';
}

export function watchState(on: (s: Power) => void) {
  const sub = native.addListener('state', (e) => on(e.state));
  on(native.state());
  return sub;
}
export const onSwiped = (f: () => void) => native.addListener('swiped', f);
export const turnOn = () => native.enable();

let scanSubs: { remove(): void }[] = [];
export async function startScan(on: (d: Found) => void, fail: (e: Error) => void) {
  scanSubs = [
    native.addListener('found', ({ services, ...d }) => on({ ...d, kind: kindOf(d.name, services) })),
    native.addListener('scanFailed', (e) => fail(new Error(`code ${e.code}`))),
  ];
  await native.startScan();
}
export function stopScan() {
  scanSubs.forEach((s) => s.remove());
  scanSubs = [];
  return native.stopScan();
}

let linkSubs: { remove(): void }[] = [];
function forget() {
  linkSubs.forEach((s) => s.remove());
  linkSubs = [];
}
/** Рвёт и готовую связь, и подключение, которое ещё идёт. */
export function closeLink() {
  forget();
  return native.disconnect();
}
/** Уведомление и служба Android: связь живёт при погасшем экране. */
export const hold = (title: string, text: string) => native.hold(title, text);
export const release = () => native.release();

/** Имя могло обмануть: нет службы одного контроллера, пробуем другую. */
export async function openLink(id: string, guess: Found['kind'], onBytes: (b: Uint8Array) => void, onLost: () => void, log: (s: string) => void): Promise<Link> {
  forget();
  linkSubs = [
    native.addListener('log', (e) => log(`# ${e.line}`)),
    native.addListener('bytes', (e) => onBytes(e.bytes)),
    native.addListener('lost', () => {
      forget();
      onLost();
    }),
  ];
  const order: Kind[] = guess === 'fardriver' ? ['fardriver', 'flipsky'] : ['flipsky', 'fardriver'];
  for (const kind of order) {
    try {
      await native.connect(id, ...PORTS[kind]);
      return { kind, send: (bytes) => native.send(bytes, PART), close: closeLink };
    } catch (e) {
      if ((e as { code?: string }).code === 'NO_SERVICE') continue;
      forget();
      throw e;
    }
  }
  forget();
  throw new Alien('no known service');
}
