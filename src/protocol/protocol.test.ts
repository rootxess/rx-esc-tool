import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { crc16, frame, FrameReader, hex } from './frame.ts';
import { CMD, FlipskyClient, parseTelemetry, parseThrottle, parseVersion, ReplyTimeout } from './flipsky.ts';
import type { Settings } from './settings.ts';
import { buildTables } from './tables.ts';
import { differs, Moved, readBlocks, valuesOf, writeChecked } from './write.ts';

const json = (f: string) => JSON.parse(readFileSync(new URL(`../../data/${f}`, import.meta.url), 'utf8'));
const tables = buildTables(json('flipsky-1.7.json'), json('flipsky-1.7-wire.json'), json('flipsky-older.json'));
const table = tables['1.7'];
const root = new URL('../../tools', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');

/** Эмулятор tools/ftesc.py через stdin и stdout: куски по 20 байт, как по Bluetooth. */
function emulator(setup = '') {
  const py = spawn(process.platform === 'win32' ? 'python' : 'python3', ['-X', 'utf8', '-u', '-c', `
import sys, time
sys.path.insert(0, sys.argv[1])
import ftesc
d = ftesc.Flipsky(lambda *a: print(*a, file=sys.stderr, flush=True)); m = d.esc[0]; s = d.esc[1]
${setup}
for line in sys.stdin:
    for _, f in d.got(bytes.fromhex(line), time.monotonic()):
        for i in range(0, len(f), 20): print(f[i:i + 20].hex(), flush=True)
`, root]);
  const said: string[] = [];
  createInterface({ input: py.stderr }).on('line', (l) => said.push(l));
  const client = new FlipskyClient(async (b) => {
    for (let i = 0; i < b.length; i += 20) py.stdin.write(hex(b.slice(i, i + 20)) + '\n');
  });
  createInterface({ input: py.stdout }).on('line', (l) => client.onBytes(Uint8Array.from(Buffer.from(l, 'hex'))));
  return { client, said, stop: () => py.kill() };
}

test('CRC и кадр по известным образцам', () => {
  assert.equal(crc16(new TextEncoder().encode('123456789')), 0x4b37);
  assert.equal(hex(frame(Uint8Array.of(0x11))), 'aa 01 11 4c 7f dd');
});

test('длинный кадр, приход по байту, мусор и битая сумма', () => {
  const long = Uint8Array.from({ length: 481 }, (_, i) => i & 255);
  const bad = frame(Uint8Array.of(1, 2, 3));
  bad[3] ^= 1;
  const all = [...bad, 0x01, ...frame(long), ...frame(Uint8Array.of(0))];
  const r = new FrameReader();
  const got = all.flatMap((x) => r.push(Uint8Array.of(x)));
  assert.deepEqual(got.map((p) => p.length), [481, 1]);
  assert.equal(r.dropped, bad.length + 1);
});

test('блоки 1.7: размер, маркер, сборка без потерь на случайных байтах', () => {
  for (const [block, size, count] of [['motor', 304, 95], ['control', 176, 69]] as const) {
    assert.equal(table.size(block), size);
    assert.equal(table.wire[block].fields.length, count);
    for (let k = 0; k < 500; k++) {
      const b = Uint8Array.from({ length: size }, () => Math.floor(Math.random() * 255));
      b.set(Buffer.from(table.wire[block].marker, 'hex'));
      const v = new DataView(b.buffer);
      let i = 4;
      for (const [, type] of table.wire[block].fields) {
        if (type === 'f32') v.setFloat32(i, (Math.random() - 0.5) * 10 ** (Math.random() * 8 - 2));
        i += { u8: 1, s8: 1, u16: 2, s16: 2, u32: 4, s32: 4, f32: 4 }[type];
      }
      assert.ok(table.matches(block, b));
    }
    const b = new Uint8Array(size);
    assert.throws(() => table.unpack(block, b), /marker/);
    b.set(Buffer.from(table.wire[block].marker, 'hex'));
    assert.throws(() => table.unpack(block, b.slice(1)), /marker/);
    assert.throws(() => table.unpack(block, b.slice(0, -1)), /length/);
  }
});

test('мотор, сброс и прошивка не отправляются ни одной командой', async () => {
  const sent: Uint8Array[] = [];
  const c = new FlipskyClient(async (b) => void sent.push(b));
  for (let code = 0; code < 256; code++) {
    if (Object.values(CMD).includes(code as never)) continue;
    await assert.rejects(c.ask(code), /not read-only/);
  }
  assert.equal(sent.length, 0);
  // Ток, Duty, обороты, определение мотора, загрузчик, стирание, прошивка, сброс, перезагрузка
  for (const code of [0x03, 0x04, 0x05, 0x06, 0x0f, 0x13, 0x16, 0x18, 0x1d, 0x20, 0x22, 0x23, 0x25, 0x26, 0x27, 0x29]) {
    assert.ok(!Object.values(CMD).includes(code as never), `0x${code.toString(16)}`);
  }
  // Запись умеет только 0x1B, прямо и через CAN
  const blocks = { motor: new Uint8Array(table.size('motor')), control: new Uint8Array(table.size('control')) };
  await assert.rejects(c.writeSettings(blocks, undefined, 1));
  await assert.rejects(c.writeSettings(blocks, 2, 1));
  assert.deepEqual(sent.map((f) => [...f.slice(0, 6)]), [[0xbb, 1, 225, 0x1b, 0, 0], [0xbb, 1, 227, 0x10, 2, 0x1b]]);
});

test('правка блока меняет только нужные байты', () => {
  for (const [block, key] of [['motor', 'motor_current'], ['control', 'adc1_voltage_max']] as const) {
    const b = Uint8Array.from({ length: table.size(block) }, () => Math.floor(Math.random() * 255));
    let at = 4;
    for (const [k, type] of table.wire[block].fields) {
      if (k === key) break;
      at += { u8: 1, s8: 1, u16: 2, s16: 2, u32: 4, s32: 4, f32: 4 }[type];
    }
    const next = table.patch(block, b, { [key]: 2.5, no_such_key: 1 });
    const changed = [...next.keys()].filter((i) => next[i] !== b[i]);
    assert.ok(changed.length > 0 && changed.every((i) => i >= at && i < at + 4));
    assert.equal(table.unpack(block, Uint8Array.from([...Buffer.from(table.wire[block].marker, 'hex'), ...next.slice(4)]))[key], 2.5);
  }
});

type Emu = ReturnType<typeof emulator>;
const attempt = (e: Emu, sent: Settings, was: Settings, can?: number, on = {}) =>
  writeChecked({ client: e.client, table, can, sent, was, stopped: async () => {}, sending: async () => {}, checking: () => {}, seen: () => {}, ...on });

test('запись: сверка, CAN, без ответа, отказ, чужое изменение', async (t) => {
  const e = emulator();
  t.after(e.stop);
  await e.client.ask(CMD.version, undefined, 5000);
  const read = async (can?: number) => valuesOf(table, await readBlocks(e.client, table, can));
  const first = await read();

  const ok = await attempt(e, { motor_current: 110, adc1_voltage_max: 2.61 }, { motor_current: 80, adc1_voltage_max: first.adc1_voltage_max });
  assert.deepEqual([ok.missed, ok.extra], [[], []]);
  assert.equal(ok.values.motor_current, 110);
  assert.ok(e.said.some((l) => l.includes('принято полей 164, изменилось 2')));

  await attempt(e, { battery_current: 55 }, { battery_current: 80 }, 2);
  assert.equal((await read(2)).battery_current, 55);
  assert.equal((await read()).battery_current, first.battery_current);

  // Сравнивали со старым числом: ничего не уходит
  let sending = 0;
  await assert.rejects(attempt(e, { motor_current: 90 }, { motor_current: 80 }, undefined, { sending: async () => void sending++ }), Moved);
  await assert.rejects(attempt(e, { motor_current: 90 }, { motor_current: 110 }, undefined, { stopped: async () => { throw new Error('spin'); }, sending: async () => void sending++ }), /spin/);
  assert.equal(sending, 0);
  assert.equal((await read()).motor_current, 110);
});

test('запись: пишет без ответа и отвечает, но не пишет', async (t) => {
  const quiet = emulator('m.noack = 1');
  const deaf = emulator('m.ignore = 1');
  t.after(quiet.stop);
  t.after(deaf.stop);
  for (const e of [quiet, deaf]) await e.client.ask(CMD.version, undefined, 5000);
  assert.deepEqual((await attempt(quiet, { motor_current: 110 }, { motor_current: 80 })).missed, []);
  assert.deepEqual((await attempt(deaf, { motor_current: 110 }, { motor_current: 80 })).missed, ['motor_current']);
});

const SIZES = { '1.0': [82, 67], '1.1': [82, 67], '1.2': [82, 72], '1.3': [83, 103], '1.4': [194, 117], '1.5': [296, 169], '1.6': [296, 176], '1.7': [304, 176] } as const;
for (const [version, sizes] of Object.entries(SIZES)) {
  test(`прошивка ${version}: чтение, каждое поле пишется отдельно, запись через CAN`, async (t) => {
    const own = tables[version];
    const e = emulator(`m.fw = s.fw = '${version}'`);
    t.after(e.stop);
    assert.deepEqual([own.size('motor'), own.size('control')], sizes);
    assert.equal(`1.${parseVersion(await e.client.ask(CMD.version, undefined, 5000)).minor}`, version);
    const blocks = await readBlocks(e.client, own);
    const now = valuesOf(own, blocks);
    assert.deepEqual(own.outside(now), []);
    // Чужая таблица к этому блоку не подходит
    for (const [other, foreign] of Object.entries(tables)) {
      const same = foreign.size('motor') === sizes[0] && foreign.size('control') === sizes[1];
      if (!same) await assert.rejects(readBlocks(e.client, foreign), /length|differs/, other);
    }
    for (const p of own.params) {
      if (p.key === 'ftesc_id') continue;
      const hi = p.max ?? (p.options?.length ?? 2) - 1;
      const x = own.fit(p.key, now[p.key] === hi ? p.min ?? 0 : hi);
      const sent = { motor: own.patch('motor', blocks.motor, { [p.key]: x }), control: own.patch('control', blocks.control, { [p.key]: x }) };
      await e.client.writeSettings(sent);
      const back = valuesOf(own, await readBlocks(e.client, own));
      assert.deepEqual([differs(now, back), differs({ [p.key]: x }, back)], [[p.key], []], p.key);
    }
    await e.client.writeSettings(blocks);
    const on = { client: e.client, table: own, can: 2, stopped: async () => {}, sending: async () => {}, checking: () => {}, seen: () => {} };
    const done = await writeChecked({ ...on, sent: { battery_current: 55, ftesc_id: 7 }, was: { battery_current: 80, ftesc_id: 2 } });
    assert.deepEqual([done.missed, done.extra, done.values.ftesc_id], [[], [], 7]);
  });
}

test('связь пропала: ответа больше не ждём', async () => {
  const c = new FlipskyClient(async () => {});
  const at = Date.now();
  const reply = c.ask(CMD.telemetry, undefined, 5000, 1);
  setTimeout(() => c.stop(), 20);
  await assert.rejects(reply, ReplyTimeout);
  assert.ok(Date.now() - at < 1000);
});

test('вольты ручки газа', async (t) => {
  const e = emulator('m.throttle = 1');
  t.after(e.stop);
  const v = parseThrottle(await e.client.ask(CMD.adc, undefined, 5000));
  assert.deepEqual(v, { gas: 3.35, brake: 0.85 });
});

test('эмулятор: версия, CAN, все настройки, показания', async (t) => {
  const e = emulator('m.rpm, m.amps, m.phase, m.volts, m.tfet, m.tmot, m.duty, m.fault = 1000, 12.5, -40, 61.2, 95, 101.5, .5, 8; s.v["motor_current"] = 7.0');
  t.after(e.stop);
  assert.deepEqual(parseVersion(await e.client.ask(CMD.version, undefined, 5000)), { major: 1, minor: 7, model: 'FT85BD' });
  assert.deepEqual([...(await e.client.ask(CMD.canList)).slice(1)], [1, 2]);
  for (const can of [undefined, 2]) {
    const m = (await e.client.ask(CMD.motorSettings, can)).slice(1);
    const c = (await e.client.ask(CMD.controlSettings, can)).slice(1);
    assert.ok(table.matches('motor', m) && table.matches('control', c));
    const all = { ...table.unpack('motor', m), ...table.unpack('control', c) };
    assert.equal(Object.keys(all).length, 164);
    assert.equal(all.motor_current, can ? 7 : 80);
    assert.equal(all.ftesc_id, can ?? 1);
    assert.deepEqual(table.outside(all), []);
  }
  const { angle, ...live } = parseTelemetry(await e.client.ask(CMD.telemetry));
  assert.deepEqual(live, { id: 1, fault: 8, volts: 61.2, batteryAmps: 12.5, motorAmps: -40, erpm: 15000, duty: 0.5, tMos: 95, tMotor: 101.5, load: 18 });
  assert.equal(parseTelemetry(await e.client.ask(CMD.telemetry, 2)).id, 2);
  assert.deepEqual(e.said, []);
});

test('эмулятор молчит: три попытки и внятная ошибка, следующий запрос проходит', async (t) => {
  const e = emulator();
  t.after(e.stop);
  await e.client.ask(CMD.version, undefined, 5000);
  const start = Date.now();
  await assert.rejects(e.client.ask(CMD.telemetry, 9, 100), ReplyTimeout);
  assert.ok(Date.now() - start >= 295);
  assert.equal(parseTelemetry(await e.client.ask(CMD.telemetry)).id, 1);
});
