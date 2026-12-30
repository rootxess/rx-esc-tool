import { AppState } from 'react-native';
import { phone, store } from './phone';
import { prefs, type Wheel } from './prefs';
import { EMPTY, kmh, ride, type Trip } from './ride';
import { FD, onSample, session, type Live } from './session';

const KEY = 'trip';
const SAVE_MS = 10_000;
/** Старше этого ответ соседа в сумму не идёт. */
export const FRESH_MS = 2000;

const read = (): Trip => {
  try {
    return { ...EMPTY, ...JSON.parse(phone.read(KEY) ?? '{}') };
  } catch {
    return EMPTY;
  }
};
/** На диск пишем редко: показания идут десять раз в секунду. */
const trip = store({ now: read() });
export const useTrip = () => trip.use((s) => s.now);
let last = 0;
let saved = 0;
const save = () => {
  saved = Date.now();
  phone.write(KEY, JSON.stringify(trip.get().now));
};

/** FarDriver хранит шину и передачу сам и шлёт обороты мотора, полюса уже учтены. */
function farWheel(): Wheel | null {
  const read = Object.values(session().reads).find((x) => x.version === FD);
  if (read?.kind !== 'ok') return null;
  const v = read.values;
  return { poles: 1, ratio: v.fd_rate_ratio, wheel: v.fd_rim * 25.4 + (2 * v.fd_tyre_width * v.fd_tyre_ratio) / 100 };
}
export const wheelOf = (): Wheel => farWheel() ?? prefs.get().wheels[session().device?.id ?? prefs.get().last?.id ?? ''] ?? {};
export function setWheel(patch: Wheel) {
  const id = session().device?.id ?? prefs.get().last?.id ?? '';
  prefs.set({ wheels: { ...prefs.get().wheels, [id]: { ...wheelOf(), ...patch } } });
}
export const speedReady = () => kmh(1, wheelOf()) !== null;
export const speedOf = (live: Live) => kmh(live.erpm, wheelOf());
/** Мощность всех контроллеров, которые отвечают. */
export const totalWatts = (now = Date.now()) =>
  Object.values(session().all).reduce((sum, x) => sum + (x.live && now - x.at < FRESH_MS ? x.live.volts * x.live.batteryAmps : 0), 0);

onSample((id, live, at) => {
  if (id !== session().active) return;
  const next = ride(trip.get().now, last ? (at - last) / 1000 : 0, speedOf(live), totalWatts(at));
  last = at;
  const old = trip.get().now;
  if (Object.keys(next).every((k) => next[k as keyof Trip] === old[k as keyof Trip])) return;
  trip.set({ now: next });
  if (at - saved > SAVE_MS) save();
});
AppState.addEventListener('change', (s) => s !== 'active' && saved && save());

export function zeroTrip() {
  trip.set({ now: EMPTY });
  save();
}
