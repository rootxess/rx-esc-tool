import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { describe, test } from 'node:test';
import { FardriverClient, FardriverTable, StreamReader, type FardriverRow } from './fardriver.ts';
import { ReplyTimeout } from './flipsky.ts';
import { hex } from './frame.ts';
import type { Settings } from './settings.ts';
import { differs, Moved } from './write.ts';

const rows: FardriverRow[] = JSON.parse(readFileSync(new URL('../../data/fardriver.json', import.meta.url), 'utf8'));
const table = new FardriverTable(rows);
const root = new URL('../../tools', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
const rowOf = (key: string) => rows.find((r) => r.key === key)!;
const example = Object.fromEntries(rows.map((r) => [r.key, r.example]));
const unhex = (s: string) => Uint8Array.from(Buffer.from(s.replace(/ /g, ''), 'hex'));

/** Один круг эмулятора: 55 кадров по 16 байт. */
const circle = (() => {
  const py = spawn(process.platform === 'win32' ? 'python' : 'python3', ['-X', 'utf8', '-c', `
import sys
sys.path.insert(0, sys.argv[1])
import fardriver
d = fardriver.Fardriver(lambda *a: None); d.got(bytes.fromhex('aa13ec075f5f6e91'), 0)
for i in range(55): d.t_next = 0; print(d.poll(1)[0].hex())
`, root]);
  const out: Uint8Array[] = [];
  createInterface({ input: py.stdout }).on('line', (l) => out.push(unhex(l)));
  return new Promise<Uint8Array[]>((ok, no) => py.on('close', () => (out.length === 55 ? ok(out) : no(new Error('emulator failed')))));
})();

/**
 * Эмулятор tools/fardriver.py через stdin и stdout, кусками по 20 байт. Поток ускорен, fast=false оставляет 30 кадров в секунду.
 * Строка «!...» в stdin: команда самому эмулятору. on: код на каждую запись, w это адрес.
 */
function emulator({ setup = '', on = 'pass', fast = true } = {}) {
  const py = spawn(process.platform === 'win32' ? 'python' : 'python3', ['-X', 'utf8', '-u', '-c', `
import sys, time, threading, queue
sys.path.insert(0, sys.argv[1])
import fardriver
d = fardriver.Fardriver(lambda *a: print(*a, file=sys.stderr, flush=True)); d.rpm = 0
q = queue.Queue(); threading.Thread(target=lambda: [q.put(l) for l in sys.stdin], daemon=True).start()
real = d.write
def write(f):
    w = f[2]; real(f)
    ${on}
d.write = write
${setup}
out = b''
while True:
    while not q.empty():
        l = q.get()
        if l[0] == '!': exec(l[1:])
        else: d.got(bytes.fromhex(l), time.monotonic())
    ${fast ? 'd.t_next = 0' : 'pass'}
    for f in d.poll(time.monotonic()): out += f
    while len(out) >= 20: print(out[:20].hex(), flush=True); out = out[20:]
    time.sleep(.001)
`, root]);
  const said: string[] = [];
  const log: string[] = [];
  createInterface({ input: py.stderr }).on('line', (l) => said.push(l));
  const client = new FardriverClient(table, async (b) => void py.stdin.write(hex(b).replace(/ /g, '') + '\n'), (l) => log.push(l));
  createInterface({ input: py.stdout }).on('line', (l) => client.onBytes(unhex(l)));
  const until = async (ready: () => unknown) => {
    for (let i = 0; !ready(); i++) {
      if (i > 1500) throw new Error(`emulator: ${said.join('\n')}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  client.start();
  return {
    client, said, log, until,
    /** Кадры записи, которые ушли контроллеру. */
    sent: () => log.filter((l) => l.startsWith('> aa c6')).map((l) => l.slice(8, 10) + ' ' + l.slice(14, 19)),
    tell: (line: string) => void py.stdin.write(`!${line}\n`),
    stop: () => (client.stop(), py.kill()),
  };
}
type Emulator = ReturnType<typeof emulator>;
const SAVE = 'a0 88 04';

const still = (c: FardriverClient) => async () => {
  if (Math.abs(c.live()!.rpm) > 0) throw new Error('spin');
};
const steps = (e: Emulator, sent: Settings, was: Settings) => {
  const said: string[] = [];
  return { said, sent, was, stopped: still(e.client), sending: async () => void said.push('sending'), checking: () => void said.push('checking'), seen: (n: number) => void said.push(String(n)) };
};
const pick = (keys: string[], from: Settings = example) => Object.fromEntries(keys.map((k) => [k, from[k]]));

test('таблица: 201 параметр, 193 на запись, каждое число держится за шаг и пределы', () => {
  assert.equal(table.params.length, 201);
  assert.equal(table.params.filter((p) => p.readonly).length, 8);
  assert.ok(rows.every((r) => !('doubt' in r)));
  for (const p of table.params) {
    const ends = p.type === 'number' ? [p.min!, p.max!] : [0, p.options!.length - 1];
    for (const x of [...ends, p.example]) {
      const fit = table.fit(p.key, x);
      assert.ok(fit >= ends[0] && fit <= ends[1], `${p.key} ${x} -> ${fit}`);
      assert.ok(Math.abs(fit - x) <= (p.grain ?? 0), `${p.key} ${x} -> ${fit}`);
      assert.equal(table.fit(p.key, fit), fit);
      if (!p.readonly) assert.deepEqual(table.refused({ [p.key]: fit }), []);
    }
    assert.equal(table.refused({ [p.key]: ends[1] + (p.grain ?? 1) }).length, 1, p.key);
    assert.equal(table.refused({ [p.key]: ends[0] - (p.grain ?? 1) }).length, 1, p.key);
  }
  assert.deepEqual(['fd_max_line', 'fd_back_p_time', 'fd_phase_offset'].map((x) => table.byKey.get(x)!.grain), [0.25, 10, 0.1]);
  assert.deepEqual(table.refused({ fd_max_line: 100.1, fd_rated_power: 1000, nope: 1, fd_max_phase: NaN }), ['fd_max_line', 'fd_rated_power', 'nope', 'fd_max_phase']);
  assert.deepEqual(table.outside(example), []);
  assert.deepEqual(table.outside({ ...example, fd_max_phase: 5000 }), ['fd_max_phase']);
});

test('каждый параметр меняет только свои биты', () => {
  const bitsOf = (r: FardriverRow) => (r.bits === 'u16' ? Array.from({ length: 16 }, (_, i) => i) : r.bits.includes(',') ? r.bits.split(',').map(Number) : (([a, b = a]) => Array.from({ length: b - a + 1 }, (_, i) => a + i))(r.bits.split('-').map(Number)));
  for (const r of rows) {
    const addr = parseInt(r.addr, 16);
    const mask = bitsOf(r).reduce((m, b) => m | (1 << b), 0);
    const ends = r.type === 'number' ? [r.min!, r.max!] : [0, r.options!.length - 1];
    for (const word of [0, 0xffff, 0xa5c3]) {
      for (const x of ends.map((e) => table.fit(r.key, e))) {
        const now = table.patch(addr, word, { [r.key]: x });
        assert.equal(now & ~mask, word & ~mask, r.key);
        assert.ok(Math.abs(table.unpack((a) => (a === addr ? now : 0))[r.key] - x) < 1e-9, `${r.key} ${x}`);
      }
    }
    assert.equal(table.patch(addr + 1, 0x1234, { [r.key]: ends[1] }), 0x1234);
  }
});

test('кадры из кусков любой длины, мусор и битая сумма', async () => {
  const frames = await circle;
  const bad = Uint8Array.from(frames[3]);
  bad[5] ^= 1;
  const old = Uint8Array.from({ length: 16 }, (_, i) => (i ? i : 0xaa));
  const all = [0x55, 0xaa, ...frames[0], ...bad, ...frames[1], ...old, ...frames[2], ...frames[0].slice(0, 9)];
  for (const size of [1, 7, 16, 20, 1000]) {
    const junk: number[] = [];
    const r = new StreamReader((b) => junk.push(...b));
    const got = Array.from({ length: Math.ceil(all.length / size) }, (_, i) => r.push(Uint8Array.from(all.slice(i * size, (i + 1) * size)))).flat();
    assert.deepEqual(got.map((p) => p.base), [0xe2, 0xe8, 0xee], `по ${size}`);
    assert.deepEqual(junk, [0x55, 0xaa, ...bad, ...old]);
    assert.equal(r.dropped, junk.length);
  }
});

test('части в любом порядке, битая и потерянная часть', async () => {
  const frames = await circle;
  const quiet = () => new FardriverClient(table, async () => {});
  const right = quiet();
  frames.forEach((f) => right.onBytes(f));
  assert.equal(right.count, right.need);
  for (let n = 0; n < 20; n++) {
    const c = quiet();
    const mixed = [...frames].map((f) => [Math.random(), f] as const).sort((a, b) => a[0] - b[0]);
    mixed.forEach(([, f]) => c.onBytes(f));
    assert.deepEqual(c.values(), right.values());
    assert.deepEqual(c.about(), right.about());
  }
  const c = quiet();
  assert.deepEqual([c.count, c.values(), c.live(), c.about()], [0, null, null, null]);
  const at = 4; // часть 0x06: датчик температуры мотора и другие настройки
  frames.forEach((f, i) => {
    if (i !== at) return c.onBytes(f);
    const bad = Uint8Array.from(f);
    bad[9] ^= 0x10;
    c.onBytes(bad);
  });
  assert.deepEqual([c.count, c.values(), c.about()], [c.need - 1, null, null]);
  assert.equal(c.live()!.tMotor, undefined);
  c.onBytes(frames[at]);
  assert.deepEqual(c.values(), right.values());
});

test('журнал: настройки один раз и при изменении, данные раз в 30, непонятное целиком', async () => {
  const frames = await circle;
  const log: string[] = [];
  const c = new FardriverClient(table, async () => {}, (l) => log.push(l));
  for (let n = 0; n < 15; n++) frames.forEach((f) => c.onBytes(f));
  assert.equal(new Set(log.slice(0, 34)).size, 34);
  assert.equal(log.length, 34 + Math.floor((15 * 28 - 7) / 30));
  const before = log.length;
  c.onBytes(Uint8Array.of(0xaa, 0x7c, 1, 2, 3));
  c.onBytes(frames[3]);
  assert.deepEqual(log.slice(before), ['? aa 7c 01 02 03']);
});

test('закрытый адрес и числа мимо таблицы не отправляются', async () => {
  const out: string[] = [];
  const c = new FardriverClient(table, async (b) => void out.push(hex(b)));
  const o = { was: {}, stopped: async () => {}, sending: async () => {}, checking: () => {}, seen: () => {} };
  for (const sent of [{ fd_rated_power: 100 }, { fd_max_line: 100.1 }, { fd_max_line: 1e6 }, { other: 1 }, {}] as Settings[]) {
    await assert.rejects(c.write({ ...o, sent }), /cannot write/);
    await assert.rejects(c.save(sent, o.stopped), /cannot write/);
  }
  const put = (c as unknown as { put(a: number, w: number): Promise<void> }).put.bind(c);
  const open = new Set(rows.filter((r) => !r.readonly).map((r) => parseInt(r.addr, 16)));
  for (let a = 0; a < 256; a++) {
    if (open.has(a)) await put(a, 1);
    else await assert.rejects(put(a, 1), /closed/, `0x${a.toString(16)}`);
  }
  await assert.rejects(put(0xa0, 0x0588), /closed/);
  assert.equal(out.length, open.size);
  await put(0xa0, 0x0488);
  // Готовый кадр из открытой карты адресов: AA C6 A0 A0 88 08, сумма C5 09
  assert.match(out.at(-1)!, /^aa c6 a0 a0 88 04 /);
});

describe('с эмулятором', { concurrency: 6 }, () => {
  test('все 201 значение, паспорт и данные на настоящей скорости', async () => {
    const e = emulator({ fast: false, setup: 'd.rpm, d.amps, d.phase, d.volts, d.tfet, d.tmot, d.fault, d.brake = -300, -10, 100, 70.5, 61, 88, 5, 1' });
    try {
      await e.until(() => e.client.values() && e.client.live());
      const v = e.client.values()!;
      assert.equal(Object.keys(v).length, 201);
      for (const r of rows) assert.ok(Math.abs(v[r.key] - r.example) <= (table.byKey.get(r.key)!.grain ?? 0) / 2 + 1e-9, `${r.key}: ${v[r.key]}, ждали ${r.example}`);
      assert.deepEqual(table.outside(v), []);
      const { motorAmps, ...live } = e.client.live()!;
      assert.ok(Math.abs(motorAmps - 100) < 0.1);
      assert.deepEqual(live, { volts: 70.5, batteryAmps: -10, rpm: -300, tMos: 61, tMotor: 88, charge: 79, gear: 1, brake: true, faults: [0, 2] });
      assert.ok(Date.now() - e.client.liveAt < 1000);
      assert.deepEqual(e.client.about(), {
        serial: 'RXEMU000000000000001', customer: 'RX', model: 'RX72V120A', firmware: 'H142', maxBattery: 120, maxMotor: 350, savedAt: new Date(2026, 11, 30, 12, 0, 0),
      });
    } finally {
      e.stop();
    }
  });

  test('запись: сверка, сохранение, до 88 04 всё теряется без питания, после остаётся', async () => {
    const e = emulator();
    try {
      // Два поля одного слова идут одним кадром; у fd_can_config в том же слове буква прошивки
      const sent = { fd_max_line: 100, fd_mid_phase_pct: table.fit('fd_mid_phase_pct', 70), fd_low_phase_pct: table.fit('fd_low_phase_pct', 40), fd_can_config: 3 };
      const o = steps(e, sent, {});
      await e.until(() => e.client.values());
      o.was = pick(Object.keys(sent), e.client.values()!);
      const before = e.client.values()!;
      const got = await e.client.write({ ...o, checking: () => (o.checking(), e.tell('print("до сохранения", d.ram[0x19], d.flash[0x19], file=sys.stderr, flush=True)')) });
      assert.deepEqual({ missed: got.missed, extra: got.extra, saved: got.saved }, { missed: [], extra: [], saved: true });
      assert.deepEqual(got.values, { ...before, ...sent });
      assert.equal(e.client.about()!.firmware, 'H142');
      assert.deepEqual(e.sent().map((s) => s.slice(0, 2)), ['19', '33', '86', 'a0']);
      assert.equal(e.sent().at(-1), SAVE);
      assert.deepEqual([o.said[0], o.said[1], o.said.at(-1)], ['sending', 'checking', String(e.client.need)]);
      assert.ok(e.said.includes('до сохранения 400 480'), e.said.join('\n'));
      e.tell('d.off(); print("включён", d.ram[0x19], file=sys.stderr, flush=True)');
      await e.until(() => e.said.includes('включён 400'));
    } finally {
      e.stop();
    }
  });

  test('соседние биты: 193 параметра по одному слову, чужие поля на месте', async () => {
    const e = emulator();
    try {
      await e.until(() => e.client.values());
      const now = e.client.values()!;
      const sent: Settings = {};
      for (const p of table.params.filter((p) => !p.readonly)) {
        const top = p.type === 'number' ? table.fit(p.key, p.max!) : p.options!.length - 1;
        sent[p.key] = differs({ x: top }, { x: now[p.key] }).length ? top : table.fit(p.key, p.min ?? 0);
      }
      const got = await e.client.write(steps(e, sent, pick(Object.keys(sent), now)));
      assert.deepEqual({ missed: got.missed, extra: got.extra, saved: got.saved }, { missed: [], extra: [], saved: true });
      const open = new Set(rows.filter((r) => !r.readonly).map((r) => r.addr));
      assert.equal(e.sent().length, open.size + 1);
      assert.equal(e.client.about()!.firmware, 'H142');
    } finally {
      e.stop();
    }
  });

  test('непринятый адрес: остальное записано, сохранения нет, питание возвращает прежнее', async () => {
    const e = emulator({ setup: 'd.can.discard(0x2D)' });
    try {
      await e.until(() => e.client.values());
      const sent = { fd_max_line: 100, fd_max_phase: 300 };
      const got = await e.client.write(steps(e, sent, pick(Object.keys(sent), e.client.values()!)));
      assert.deepEqual({ missed: got.missed, extra: got.extra, saved: got.saved }, { missed: ['fd_max_phase'], extra: [], saved: false });
      assert.equal(got.values.fd_max_line, 100);
      // Сохранить вручную тоже нельзя, пока не сошлось всё
      const again = await e.client.save(sent, still(e.client));
      assert.deepEqual([again.missed, again.saved], [['fd_max_phase'], false]);
      assert.ok(!e.sent().includes(SAVE));
      e.tell('d.off()');
      await e.until(() => e.client.values()!.fd_max_line === example.fd_max_line);
    } finally {
      e.stop();
    }
  });

  test('само изменилось лишнее: не сохраняем; save после решения человека сохраняет', async () => {
    const e = emulator({ on: 'if w == 0x19: d.ram[0x2D] = 800' });
    try {
      await e.until(() => e.client.values());
      const sent = { fd_max_line: 100 };
      const got = await e.client.write(steps(e, sent, pick(['fd_max_line'], e.client.values()!)));
      assert.deepEqual({ missed: got.missed, extra: got.extra, saved: got.saved }, { missed: [], extra: ['fd_max_phase'], saved: false });
      assert.ok(!e.sent().includes(SAVE));
      assert.equal((await e.client.save(sent, still(e.client))).saved, true);
      assert.equal(e.sent().at(-1), SAVE);
    } finally {
      e.stop();
    }
  });

  test('поток показывает новое только после сохранения: сверка не сходится, 88 04 не уходит', async () => {
    const e = emulator({ setup: 'd.hold = 1' });
    try {
      await e.until(() => e.client.values());
      const got = await e.client.write(steps(e, { fd_max_line: 100 }, { fd_max_line: example.fd_max_line }));
      assert.deepEqual([got.missed, got.saved, e.sent().length], [['fd_max_line'], false, 1]);
    } finally {
      e.stop();
    }
  });

  test('колесо закрутилось посередине записи: дальше ни одного кадра', async () => {
    const e = emulator({ on: 'd.rpm = 200' });
    try {
      await e.until(() => e.client.values());
      const sent = { fd_max_line: 100, fd_max_phase: 300 };
      const o = steps(e, sent, pick(Object.keys(sent), e.client.values()!));
      await assert.rejects(e.client.write(o), /spin/);
      assert.deepEqual([o.said, e.sent().length], [['sending'], 1]);
      await assert.rejects(e.client.save({ fd_max_line: 100 }, still(e.client)), /spin/);
      assert.equal(e.sent().length, 1);
    } finally {
      e.stop();
    }
  });

  test('колесо крутится с самого начала: не отправлено ничего', async () => {
    const e = emulator({ setup: 'd.rpm = 200' });
    try {
      await e.until(() => e.client.values());
      const o = steps(e, { fd_max_line: 100 }, { fd_max_line: example.fd_max_line });
      await assert.rejects(e.client.write(o), /spin/);
      assert.deepEqual([o.said, e.sent()], [[], []]);
    } finally {
      e.stop();
    }
  });

  test('обрыв посередине: молчание и потеря связи кончаются ошибкой, после подключения save сохраняет', async () => {
    const e = emulator({ on: 'if w == 0x2D: d.mute = 1' });
    try {
      await e.until(() => e.client.values());
      const sent = { fd_max_phase: 300, fd_max_line: 100 };
      const o = steps(e, sent, pick(Object.keys(sent), e.client.values()!));
      const order = table.addresses(Object.keys(sent));
      assert.deepEqual(order, [0x2d, 0x19]);
      await assert.rejects(e.client.write(o), ReplyTimeout);
      assert.deepEqual([o.said, e.sent().length], [['sending'], 1]);
      e.tell('d.mute = 0');
      await e.until(() => e.client.values()!.fd_max_phase === 300);
      const half = await e.client.save(sent, still(e.client));
      assert.deepEqual([half.missed, half.saved, e.sent().length], [['fd_max_line'], false, 1]);
      const cut = e.client.save({ fd_max_phase: 300 }, still(e.client));
      e.client.stop();
      await assert.rejects(cut, ReplyTimeout);
      e.client.start();
      assert.equal((await e.client.save({ fd_max_phase: 300 }, still(e.client))).saved, true);
    } finally {
      e.stop();
    }
  });

  test('числа успели поменяться: не пишем и отдаём свежие', async () => {
    const e = emulator();
    try {
      await e.until(() => e.client.values());
      await assert.rejects(e.client.write(steps(e, { fd_max_line: 100 }, { fd_max_line: 90 })), (x) => x instanceof Moved && x.values.fd_max_line === example.fd_max_line);
      assert.deepEqual(e.sent(), []);
    } finally {
      e.stop();
    }
  });
});

test('сверка не принимает части, пришедшие до отправки', async () => {
  const frames = await circle;
  let c: FardriverClient;
  const out: string[] = [];
  c = new FardriverClient(table, async (b) => void out.push(hex(b)));
  const feed = (from = frames) => from.forEach((f) => c.onBytes(f));
  feed();
  const state: string[] = [];
  const job = c.write({
    sent: { fd_max_line: 100 }, was: { fd_max_line: example.fd_max_line }, stopped: async () => {}, sending: async () => {},
    checking: () => void state.push('checking'), seen: (n) => void state.push(String(n)),
  }).then((r) => (state.push('done'), r));
  const pause = () => new Promise((r) => setTimeout(r, 5));
  await pause();
  assert.deepEqual(out, []); // старых частей мало: круг нужен свежий
  feed();
  await pause();
  feed(frames.slice(0, 3));
  await pause();
  assert.equal(out.length, 1);
  assert.deepEqual(state, ['checking']);
  // Свежие кадры со старым числом: три круга, и ответ «не записано»
  for (let n = 0; n < 3; n++) {
    assert.ok(!state.includes('done'));
    feed();
    await pause();
  }
  const r = await job;
  assert.deepEqual([r.missed, r.saved, out.length], [['fd_max_line'], false, 1]);
  await assert.rejects(Promise.race([c.save({ fd_max_line: 100 }, async () => {}), pause().then(() => { throw new Error('ждёт новых частей'); })]), /ждёт новых/);
  c.stop();
});
