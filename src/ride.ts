/** Скорость и поездка. Чистый счёт, без экрана и связи. */
export type Wheel = { poles?: number; ratio?: number; wheel?: number };
export type Trip = { km: number; seconds: number; wh: number; top: number; peak: number };
export const EMPTY: Trip = { km: 0, seconds: 0, wh: 0, top: 0, peak: 0 };
export const MILE = 0.621371;

/** км/ч: электрические обороты, делённые на пары полюсов и передачу, на длину окружности. null: чисел ещё нет. */
export const kmh = (erpm: number, w: Wheel): number | null =>
  w.poles && w.ratio && w.wheel ? ((Math.abs(erpm) / w.poles / w.ratio) * Math.PI * w.wheel * 60) / 1e6 : null;

/** Разрыв длиннее секунды не считаем: что было без связи, неизвестно. */
const GAP = 1;
export function ride(trip: Trip, dt: number, speed: number | null, watts: number): Trip {
  const s = dt > 0 && dt <= GAP ? dt : 0;
  const v = speed ?? 0;
  return {
    km: trip.km + (v * s) / 3600,
    seconds: trip.seconds + (v > 1 ? s : 0),
    wh: trip.wh + (watts * s) / 3600,
    top: Math.max(trip.top, v),
    peak: Math.max(trip.peak, Math.abs(watts)),
  };
}
/** Расход на километр. Первые сто метров число прыгает, его не показываем. */
export const perKm = (t: Trip) => (t.km >= 0.1 ? t.wh / t.km : null);
