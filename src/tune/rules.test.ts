import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { Param, Settings } from '../protocol/settings.ts';
import { buildTables } from '../protocol/tables.ts';
import { GROUPS, parse, POPULAR, rules, tidy } from './rules.ts';

const json = (f: string) => JSON.parse(readFileSync(new URL(`../../data/${f}`, import.meta.url), 'utf8'));
const params: Param[] = json('flipsky-1.7.json');
const tables = buildTables(params, json('flipsky-1.7-wire.json'), json('flipsky-older.json'));
const look = { en: false, terms: false };
const r = rules(params, () => look);
const now: Settings = Object.fromEntries(params.map((p) => [p.key, p.default]));
const ctx = (draft: Settings = {}, more = {}) => ({ now, draft, id: 1, others: [], known: {}, ...more });
const levels = (key: string, v: number, draft: Settings = {}, more = {}) => r.warnings(r.at(key), v, ctx(draft, more)).map((w) => w.level);

test('группы покрывают 164 настройки FTESC и 201 FarDriver', () => {
  assert.equal(params.length, 164);
  const fd: { key: string; group: string }[] = json('fardriver.json');
  const all = [...params, ...fd];
  assert.equal(fd.length, 201);
  assert.deepEqual([...new Set(all.map((p) => p.group))].sort(), GROUPS.map((g) => g.key).sort());
  for (const p of params) assert.equal(GROUPS.find((g) => g.key === p.group)!.block, p.block, p.key);
  const keys = new Set(all.map((p) => p.key));
  for (const k of [...POPULAR, ...GROUPS.flatMap((g) => g.keys)]) assert.ok(keys.has(k), k);
});

test('ввод и показ чисел', () => {
  assert.equal(parse('1 100,5'), 1100.5);
  assert.equal(parse('−3.7'), -3.7);
  assert.equal(parse('5.'), 5);
  for (const bad of ['', '-', '1,1,1', 'abc', '1e3']) assert.ok(Number.isNaN(parse(bad)), bad);
  assert.equal(r.nf(-12345.5), '−12\u00a0345,5');
  assert.equal(r.nf(-0.0000001), '0');
  assert.deepEqual(tidy({ a: Math.fround(0.85), b: 150000 }), { a: 0.85, b: 150000 });
  // Торможение у Flipsky с минусом, человек видит величину
  const brake = r.at('motor_brake_current');
  assert.equal(r.show(brake, -80), '80\u00a0А');
  assert.deepEqual(r.limits(brake), [0, -brake.min!]);
});

test('стоп: вне предела, пары, занятый номер', () => {
  assert.deepEqual(levels('motor_current', 1100), ['stop']);
  assert.deepEqual(levels('motor_brake_current', 10), ['stop']);
  assert.deepEqual(levels('battery_cutoff_voltage_end', now.battery_cutoff_voltage_start), ['stop']);
  assert.deepEqual(levels('ftesc_id', 2, {}, { others: [2] }), ['stop']);
  assert.deepEqual(levels('ftesc_id', 3, {}, { others: [2] }).includes('stop'), false);
  // Пара смотрит и на черновик
  assert.ok(!levels('battery_cutoff_voltage_end', now.battery_cutoff_voltage_start, { battery_cutoff_voltage_start: now.battery_cutoff_voltage_start + 0.2 }).includes('stop'));
});

test('опасно: вдвое больше, ослабление поля, смена входа', () => {
  assert.ok(levels('motor_current', now.motor_current * 2).includes('risk'));
  assert.ok(levels('motor_fwc_current_max', now.motor_current / 4 + 1).includes('risk'));
  assert.ok(levels('input_signal_type', 0).includes(now.input_signal_type === 0 ? 'note' : 'risk') || now.input_signal_type === 0);
  assert.deepEqual(levels('motor_current', now.motor_current), []);
});

test('измерения мотора закрыты, черновик с ними не пройдёт', () => {
  for (const p of params) assert.equal(!!r.locked(p.key), ['ident', 'calib'].includes(p.group), p.key);
  assert.deepEqual(r.stops(ctx({ motor_r: 20, motor_current: 90 })), ['motor_r']);
  assert.deepEqual(r.carry({ motor_current: 90, ftesc_id: 4, motor_r: 1, battery_current: now.battery_current }, now, r.at), { values: { motor_current: 90 }, skipped: ['ftesc_id', 'motor_r'] });
});

test('поиск на двух языках и словами владельцев', () => {
  const first = (q: string) => r.search(q)[0]?.key;
  assert.equal(first('фазный'), 'motor_current');
  assert.equal(first('линейный'), 'battery_current');
  assert.equal(first('field weakening'), 'motor_fwc_current_max');
  assert.ok(r.search('холлы').some((p) => p.key === 'startup_mode'));
  assert.ok(r.search('отсечка').length >= 2);
  assert.deepEqual(r.search('  '), []);
  assert.deepEqual(r.search('ыыыы'), []);
});

for (const [version, table] of Object.entries(tables)) {
  test(`прошивка ${version}: подписи, предупреждения и поиск на обоих языках`, () => {
    const v = rules(table.params, () => look);
    const now: Settings = Object.fromEntries(table.params.map((p) => [p.key, p.default]));
    const full = (s: string, en: boolean) => assert.ok(s && !/undefined|NaN/.test(s) && !(en && /[А-Яа-я]/.test(s)), s);
    for (const en of [false, true]) {
      Object.assign(look, { en, terms: en });
      for (const g of v.groups) {
        full(v.summary(g.key, (k) => now[k], true), en);
        full(`:${v.groupNote(g.key, (k) => now[k])}`, en);
      }
      for (const p of table.params) {
        full(v.full(p), en);
        full(v.show(p, p.default), en);
        if (p.type !== 'number') for (let i = 0; i < v.options(p).length; i++) full(v.show(p, i), en);
        const tries = p.type === 'number' ? [p.min!, p.max!, p.max! * 2 + 1, p.default * 2] : [0, 1, 99];
        for (const x of tries) for (const w of v.warnings(p, x, { now, draft: { [p.key]: x }, id: 1, others: [2], known: {} })) full(w.text, en);
        assert.ok(v.search(p.en).includes(p) && v.search(p.name).includes(p), p.key);
      }
    }
    Object.assign(look, { en: false, terms: false });
    assert.ok(v.popular.length >= 4);
    assert.equal(new Set(table.params.map((p) => v.full(p) + p.group)).size, table.params.length);
    assert.deepEqual(v.stops({ now, draft: { no_such_key: 1 }, id: 1, others: [], known: {} }), ['no_such_key']);
  });
}

test('перенос между прошивками: вариант по названию, число по пределам', () => {
  const old = rules(tables['1.0'].params, () => look);
  const gear = old.at('adc_control_mode');
  const base: Settings = Object.fromEntries(tables['1.0'].params.map((p) => [p.key, p.default]));
  // «Current Brake» на 1.7 четвёртый, на 1.0 третий
  assert.equal(r.at('adc_control_mode').optionsEn![4], gear.optionsEn![3]);
  assert.deepEqual(old.carry({ adc_control_mode: 4 }, base, r.at).values, { adc_control_mode: 3 });
  // Такого режима и такого тока на 1.0 нет
  assert.deepEqual(old.carry({ adc_control_mode: 13, motor_current: 700, motor_gear_speed_4: 100 }, base, r.at), { values: {}, skipped: ['adc_control_mode', 'motor_current', 'motor_gear_speed_4'] });
  // Черновик с 1.7 на том же контроллере после смены прошивки: 600 А можно на 1.7, а на 1.0 предел 500
  assert.deepEqual([r.limits(r.at('motor_current'))[1], old.limits(old.at('motor_current'))[1]], [800, 500]);
  assert.deepEqual(r.stops({ now, draft: { motor_current: 600 }, id: 1, others: [], known: {} }), []);
  assert.deepEqual(old.carry({ motor_current: 600, battery_current: 60, motor_gear_speed_4: 100, adc_control_mode: 4 }, base, r.at, true), {
    values: { battery_current: 60, adc_control_mode: 3 },
    skipped: ['motor_current', 'motor_gear_speed_4'],
  });
  assert.ok(old.locked('motor_r') && rules(tables['1.2'].params, () => look).locked('adc_control_device_type') && !old.locked('adc_control_device_type'));
});
