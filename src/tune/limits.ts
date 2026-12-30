import { FD, session } from '../session';

const FULL_CELL = 4.2;
/** Напряжение батареи у FarDriver записано по паспорту, это столько на банку. */
const NOMINAL_CELL = 3.6;
/** Пределы из настроек контроллера: для шкал, меток и предупреждений. Без настроек их нет. */
export type Limits = {
  battery?: number;
  motor?: number;
  /** С этой температуры тяга снижается. */
  mos?: number;
  mot?: number;
  /** Напряжение батареи: полная, начало отсечки, полная отсечка. */
  full?: number;
  low?: number;
  off?: number;
};

export function limitsOf(id: number): Limits {
  const read = session().reads[id];
  if (read?.kind !== 'ok') return {};
  const v = read.values;
  if (read.version === FD)
    return { battery: v.fd_max_line, motor: v.fd_max_phase, mos: v.fd_mos_temp, mot: v.fd_motor_temp, full: (v.fd_rated_voltage / NOMINAL_CELL) * FULL_CELL, off: v.fd_low_vol };
  const cells = v.battery_cells_series;
  const pack = (x?: number) => (cells && x ? x * cells : undefined);
  return {
    battery: v.battery_current,
    motor: v.motor_current,
    mos: v.limitation_mosfet_cutoff_temp_start,
    mot: v.limitation_motor_cutoff_temp_start,
    full: pack(FULL_CELL),
    low: pack(v.battery_cutoff_voltage_start),
    off: pack(v.battery_cutoff_voltage_end),
  };
}
/** Верх шкалы мощности: столько батарея может отдать всем контроллерам. */
export function topWatts(ids: number[]): number {
  const sum = ids.reduce((all, id) => {
    const { battery, full } = limitsOf(id);
    return all + (battery && full ? battery * full : 0);
  }, 0);
  return sum || 4000;
}
