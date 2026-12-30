import { fault, num, t } from '../i18n';
import { prefs, type ReadingKey } from '../prefs';
import { MILE, perKm } from '../ride';
import { session, useSession } from '../session';
import { nameOf } from '../tune';
import { limitsOf } from '../tune/limits';
import { speedOf, useTrip } from '../trip';
import { useNow, STALE_MS } from './clock';
import { C } from './colors';
import type { IconName } from './kit';

type Bar = { value: string; share: number; tone?: string };
export type Reading = {
  name: string;
  value: string;
  unit: string;
  icon: IconName;
  /** Запас до предела и подпись в конце полоски. */
  cap?: { share: number; end: string };
  /** Своя строка у каждого контроллера. */
  pair?: { end: string; rows: (Bar & { n: string })[] };
};
export type Alert = { head: string; text: string; tone: string; key?: ReadingKey; big?: string; unit?: string };

const part = (v: number, to?: number, from = 0) => (to && to > from ? Math.min(1, Math.max(0, (v - from) / (to - from))) : 0);

/** Всё, что показывают «Приборы»: сумма по шине, показания для плиток и предупреждение. */
export function useReadings() {
  const all = useSession((s) => s.all);
  const ids = useSession((s) => s.ids);
  const active = useSession((s) => s.active);
  const lost = useSession((s) => s.phase === 'lost');
  useSession((s) => s.reads);
  const miles = prefs.use((s) => s.miles);
  prefs.use((s) => s.wheels);
  const trip = useTrip();
  const now = useNow();

  const units = ids.map((id) => {
    const seen = all[id];
    const live = seen?.live ?? null;
    return { id, live, limits: limitsOf(id), fresh: !!live && (lost || Date.now() - seen.at < STALE_MS) };
  });
  const on = units.filter((u) => u.fresh && u.live);
  const main = units.find((u) => u.id === active);
  const live = main?.live ?? on[0]?.live ?? null;
  const silent = lost ? [] : units.filter((u) => u.live && !u.fresh);
  const many = ids.length > 1;

  const sum = (get: (u: (typeof on)[number]) => number) => on.reduce((a, u) => a + get(u), 0);
  const watts = sum((u) => u.live!.volts * u.live!.batteryAmps);
  const duties = on.map((u) => u.live!.duty).filter((x) => x !== undefined);
  const duty = duties.length ? Math.max(...duties.map(Math.abs)) * 100 : undefined;
  const dist = miles ? MILE : 1;
  const far = miles ? t.mi : t.km;
  const speed = live && speedOf(live);
  const speedUnit = miles ? t.mph : t.kmh;

  const end = (x?: number) => (x ? t.upTo(num(x)) : '');
  const dash = '–';
  /** Показание, которое у каждого контроллера своё. */
  const each = (name: string, icon: IconName, unit: string, get: (x: NonNullable<typeof live>) => number, limit: (u: (typeof units)[number]) => number | undefined): Reading => {
    const most = on.length ? Math.max(...on.map((u) => get(u.live!))) : undefined;
    const cap = on[0] && limit(on[0]);
    const base = { name, icon, unit, value: most === undefined ? dash : num(most) };
    if (!many) return { ...base, cap: cap && most !== undefined ? { share: part(most, cap), end: end(cap) } : undefined };
    const ends = [...new Set(on.map(limit))];
    const rows = units
      .map((u) => ({ n: `№${u.id}`, sort: u.fresh && u.live ? get(u.live) : -1e9, value: u.fresh && u.live ? num(get(u.live)) : dash, share: u.fresh && u.live ? part(get(u.live), limit(u)) : 0 }))
      // Больше двух не помещается: показываем два наибольших
      .sort((a, b) => (units.length > 2 ? b.sort - a.sort : 0))
      .slice(0, 2);
    return { ...base, pair: { end: ends.length === 1 ? end(ends[0]) : '', rows } };
  };

  const use = perKm(trip);
  const pack = on[0]?.limits;
  const amps = sum((u) => u.live!.batteryAmps);
  const ampsTop = on.every((u) => u.limits.battery) ? sum((u) => u.limits.battery!) : undefined;
  const list: Partial<Record<ReadingKey, Reading>> = {
    volt: { name: t.readings.volt, icon: 'lightning', unit: t.v, value: live ? num(live.volts, 1) : dash, cap: live && pack?.full ? { share: part(live.volts, pack.full, pack.off), end: end(pack.full) } : undefined },
    battery: { name: t.readings.battery, icon: 'battery', unit: t.a, value: on.length ? num(amps) : dash, cap: ampsTop ? { share: part(amps, ampsTop), end: end(ampsTop) } : undefined },
    motor: each(t.readings.motor, 'motor', t.a, (x) => Math.abs(x.motorAmps), (u) => u.limits.motor),
    ...(duty === undefined ? {} : { duty: { name: t.readings.duty, icon: 'pie-chart' as const, unit: '%', value: num(duty), cap: { share: part(duty, 100), end: end(100) } } }),
    mos: each(session().kind === 'fardriver' ? t.mosFar : t.readings.mos, 'fire', '°C', (x) => x.tMos, (u) => u.limits.mos),
    ...(live?.tMotor === undefined ? {} : { mot: each(t.readings.mot, 'motor', '°C', (x) => x.tMotor ?? 0, (u) => u.limits.mot) }),
    ...(live?.charge === undefined ? {} : { charge: { name: t.charge, icon: 'battery' as const, unit: '%', value: num(live.charge), cap: { share: part(live.charge, 100), end: '' } } }),
    ...(speed === null
      ? {}
      : {
          top: { name: t.readings.top, icon: 'gauge' as const, unit: speedUnit, value: num(trip.top * dist) },
          use: { name: t.readings.use, icon: 'battery' as const, unit: t.whPer(far), value: use === null ? dash : num(use / dist) },
          dist: { name: t.readings.dist, icon: 'clock' as const, unit: far, value: num(trip.km * dist, 1) },
        }),
    time: { name: t.readings.time, icon: 'clock', unit: t.min, value: num(Math.floor(trip.seconds / 60)) },
  };

  const who = (u: (typeof units)[number]) => (many ? nameOf(u.id) : '');
  const warn = (): Alert | null => {
    if (lost) return null;
    const bad = on.find((u) => u.live!.fault);
    if (bad) {
      const [head, text] = fault(bad.live!.fault);
      return { head: many ? `${who(bad)}: ${head.toLowerCase()}` : head, text, tone: C.stop };
    }
    const deg = (x: number) => `${num(x)} °C`;
    const warm = on.find((u) => u.limits.mos && u.live!.tMos >= u.limits.mos);
    if (warm) return { head: t.hotMos(who(warm) || t.controller), text: t.hotText(deg(warm.limits.mos!)), tone: C.stop, key: 'mos', big: num(warm.live!.tMos), unit: '°C' };
    const boil = on.find((u) => u.limits.mot && (u.live!.tMotor ?? 0) >= u.limits.mot);
    if (boil) return { head: t.hotMotor(who(boil)), text: t.hotText(deg(boil.limits.mot!)), tone: C.stop, key: 'mot', big: num(boil.live!.tMotor!), unit: '°C' };
    const vol = (x: number) => `${num(x, 1)} ${t.v}`;
    if (live && pack?.low && live.volts <= pack.low) return { head: t.lowBattery, text: pack.off ? t.lowText(vol(pack.low), vol(pack.off)) : t.lowSoon(vol(pack.low)), tone: C.warn, key: 'volt', big: num(live.volts, 1), unit: t.v };
    return null;
  };
  return {
    all: list, live, watts, duty, speed: speed === null ? null : speed * dist, speedUnit, trip, far, many, ids, lost,
    silent: silent.map((u) => u.id), alert: warn(), age: Math.max(0, Math.round((now - (all[active]?.at ?? now)) / 1000)),
  };
}
