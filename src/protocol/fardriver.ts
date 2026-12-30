import { ReplyTimeout } from './flipsky.ts';
import { hex } from './frame.ts';
import type { Param, Settings } from './settings.ts';
import { check, differs, Moved, type Checked } from './write.ts';

/**
 * FarDriver, новый формат. Контроллер сам шлёт память по кругу: 55 мест, 34 части по шесть слов.
 * Настройки и данные собираем из этого потока. На запись он не отвечает: приняты ли числа, видно по новым частям.
 */
const DATA = [0xe2, 0xe8, 0xee];
const ROUND = [
  [0x00, 0x06, 0x0c, 0x12], [0x18, 0x1e, 0x24, 0x2a], [0x30, 0x5d, 0x63, 0x69], [0x7c, 0x82, 0x88, 0x8e],
  [0x94, 0x9a, 0xa0, 0xa6], [0xac, 0xb2, 0xb8, 0xbe], [0xc4, 0xca, 0xd0], [0xd6, 0xdc, 0xf4, 0xfa],
].flatMap((bases) => [...DATA, ...bases]);
/** Части, которые меняются сами: журнал пишет их изредка. */
const MOVING = new Set([...DATA, 0xd6, 0xdc, 0xf4, 0xfa]);
/** Части, из которых собираются живые данные. */
const LIVE = [...DATA, 0xd6, 0xf4];
/** Паспорт: код заказчика, дата, пределы тока, прошивка, серийный номер. */
const ABOUT = [0x20, 0x22, 0x23, 0x24, 0x63, 0x64, 0x86, 0x87, 0xa1, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa];
const baseOf = (addr: number) => ROUND.find((b) => addr >= b && addr < b + 6)!;

const FRAME = 16;
const ASK = Uint8Array.of(0xaa, 0x13, 0xec, 0x07, 0x5f, 0x5f, 0x6e, 0x91);
const ASK_EVERY = 2000;
const SAVE = { addr: 0xa0, word: 0x0488 };
/** Столько ждём хоть один кадр и столько полный круг, он занимает около двух секунд. */
const SILENCE = 5000;
const ROUND_LIMIT = 20000;
/** Сразу после отправки могут дойти кадры, собранные до неё, поэтому не сошлось с первого круга: ждём ещё. */
const ROUNDS = 3;

function crc(data: Uint8Array): number {
  let c = 0x7f3c;
  for (const x of data) {
    c ^= x;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >> 1) ^ 0xa001 : c >> 1;
  }
  return c;
}

export type Part = { base: number; words: number[]; raw: Uint8Array };

/** Кадры из кусков любой длины. Всё, что не сложилось в кадр, отдаём в junk. */
export class StreamReader {
  dropped = 0;
  private buf: number[] = [];
  private lost: number[] = [];
  private junk: (bytes: Uint8Array) => void;

  constructor(junk: (bytes: Uint8Array) => void = () => {}) {
    this.junk = junk;
  }

  push(chunk: Uint8Array): Part[] {
    const b = this.buf;
    for (const x of chunk) b.push(x);
    const out: Part[] = [];
    while (b.length >= 2) {
      const place = b[1] - 0x80;
      if (b[0] === 0xaa && place >= 0 && place < ROUND.length) {
        if (b.length < FRAME) break;
        const raw = Uint8Array.from(b.slice(0, FRAME));
        if (crc(raw.subarray(0, 14)) === (raw[14] | (raw[15] << 8))) {
          b.splice(0, FRAME);
          this.spill();
          out.push({ base: ROUND[place], words: Array.from({ length: 6 }, (_, k) => raw[2 + 2 * k] | (raw[3 + 2 * k] << 8)), raw });
          continue;
        }
      }
      this.lost.push(b.shift()!);
      this.dropped++;
      if (this.lost.length >= 64) this.spill();
    }
    return out;
  }

  private spill() {
    if (this.lost.length) this.junk(Uint8Array.from(this.lost.splice(0)));
  }
}

/** Строка data/fardriver.json. scale: множитель слова, дробью или числом. Минус: в поле лежит число со знаком. */
export type FardriverRow = Omit<Param, 'block' | 'default' | 'step' | 'scale'> & { addr: string; bits: string; scale: string; example: number };
export type FardriverParam = Param & {
  example: number;
  /** Шаг, с которым число хранит контроллер. */
  grain?: number;
};
type Place = { addr: number; bits: number[]; mul: number; div: number; signed: boolean };

function place({ addr, bits, scale }: FardriverRow): Place {
  const [a, b = '1'] = scale.replace('-', '').split('/');
  const ten = 10 ** (a.split('.')[1]?.length ?? 0);
  const [lo, hi = lo] = bits === 'u16' ? [0, 15] : bits.split('-').map(Number);
  return {
    addr: parseInt(addr, 16),
    bits: bits.includes(',') ? bits.split(',').map(Number) : Array.from({ length: hi - lo + 1 }, (_, i) => lo + i),
    mul: Math.round(Number(a) * ten) * (scale.startsWith('-') ? -1 : 1),
    div: Number(b) * ten,
    signed: scale.startsWith('-'),
  };
}

export class FardriverTable {
  readonly params: FardriverParam[];
  readonly byKey: Map<string, FardriverParam>;
  private places: Map<string, Place>;

  constructor(rows: FardriverRow[]) {
    this.places = new Map(rows.map((r) => [r.key, place(r)]));
    this.params = rows.map(({ addr, bits, scale, ...p }) => {
      const base = { ...p, block: 'control' as const, default: p.example };
      if (p.type !== 'number') return base;
      const { mul, div } = this.places.get(p.key)!;
      const grain = Math.abs(mul) / div;
      // Кнопки «больше» и «меньше» идут шагом контроллера, только когда он крупный или само число маленькое
      const step = !scale.includes('/') && (grain > 1 || p.max! <= 5) ? grain : 1;
      return { ...base, grain, step };
    });
    this.byKey = new Map(this.params.map((p) => [p.key, p]));
  }

  /** Адреса всех параметров, либо только названных. */
  addresses(keys: Iterable<string> = this.places.keys()): number[] {
    return [...new Set([...keys].map((k) => this.places.get(k)!.addr))];
  }

  unpack(word: (addr: number) => number): Settings {
    const out: Settings = {};
    for (const [key, { addr, bits, mul, div, signed }] of this.places) {
      const w = word(addr);
      let raw = bits.reduce((n, bit, i) => n | (((w >> bit) & 1) << i), 0);
      if (signed && raw >> (bits.length - 1)) raw -= 1 << bits.length;
      out[key] = (raw * mul) / div || 0;
    }
    return out;
  }

  /** Слово адреса, где изменены только биты параметров из changes. */
  patch(addr: number, word: number, changes: Settings): number {
    let w = word;
    for (const [key, x] of Object.entries(changes)) {
      const p = this.places.get(key)!;
      if (p.addr !== addr) continue;
      const raw = Math.round((x * p.div) / p.mul);
      p.bits.forEach((bit, i) => (w = (w & ~(1 << bit)) | (((raw >> i) & 1) << bit)));
    }
    return w;
  }

  /** Ближайшее число, которое контроллер может хранить и которое не выходит за пределы. */
  fit(key: string, x: number): number {
    const p = this.byKey.get(key)!;
    if (p.type !== 'number') return Math.round(x);
    const { mul, div } = this.places.get(key)!;
    const m = Math.abs(mul);
    const lo = Math.ceil((p.min! * div) / m - 1e-6);
    const hi = Math.floor((p.max! * div) / m + 1e-6);
    return (Math.min(hi, Math.max(lo, Math.round((x * div) / m))) * m) / div;
  }

  outside(values: Settings): string[] {
    return this.params
      .filter((p) => {
        const x = values[p.key];
        const gap = p.grain ?? 0;
        return !(x > (p.min ?? 0) - gap - 1e-9 && x < (p.max ?? p.options!.length - 1) + gap + 1e-9);
      })
      .map((p) => p.key);
  }

  /** Чего писать нельзя: чужой ключ, поле только для показа, число вне пределов или мимо шага. */
  refused(sent: Settings): string[] {
    return Object.entries(sent)
      .filter(([key, x]) => {
        const p = this.byKey.get(key);
        if (!p || p.readonly || !Number.isFinite(x)) return true;
        const top = p.type === 'number' ? p.max! : p.options!.length - 1;
        return x < (p.min ?? 0) || x > top || differs({ x }, { x: this.fit(key, x) }).length > 0;
      })
      .map(([key]) => key);
  }
}

export type FardriverLive = {
  volts: number;
  batteryAmps: number;
  /** Больший из двух фазных токов. Знака нет. */
  motorAmps: number;
  /** Слово E5 как есть: у мотор-колеса это могут быть не обороты колеса. */
  rpm: number;
  tMos: number;
  /** Нет, если датчик температуры мотора выключен в настройках. */
  tMotor?: number;
  charge?: number;
  gear: number;
  brake: boolean;
  /** Номера битов защиты, 0–14. */
  faults: number[];
};
export type FardriverAbout = {
  serial?: string;
  customer?: string;
  /** Код заказчика, напряжение и предел тока батареи: начало названия, которое собирает FarDriver. */
  model?: string;
  firmware?: string;
  maxBattery: number;
  maxMotor: number;
  savedAt?: Date;
};
export type Written = Checked & {
  /** Команда сохранения ушла, и после неё числа остались новыми. */
  saved: boolean;
};

export class FardriverClient {
  readonly table: FardriverTable;
  /** Сколько частей с настройками нужно и сколько уже есть. */
  readonly need: number;
  /** Когда пришла самая старая из трёх быстрых частей с данными. */
  liveAt = 0;
  private output: (bytes: Uint8Array) => Promise<void>;
  private log: (line: string) => void;
  private reader: StreamReader;
  private words = new Uint16Array(256);
  /** Каждый кадр получает номер. По нему видно, пришла часть до отправки или после. */
  private tick = 0;
  private parts = new Map<number, { tick: number; at: number; raw: string }>();
  private wanted: number[];
  private heard = 0;
  private skipped = 0;
  private busy = false;
  private timer?: ReturnType<typeof setInterval>;
  private waiting?: { wake(): void; fail(e: Error): void };

  constructor(table: FardriverTable, write: (bytes: Uint8Array) => Promise<void>, log: (line: string) => void = () => {}) {
    this.table = table;
    this.output = write;
    this.log = log;
    this.wanted = [...new Set([...table.addresses(), ...ABOUT].map(baseOf))];
    this.need = this.wanted.length;
    this.reader = new StreamReader((bytes) => log(`? ${hex(bytes)}`));
  }

  get count() {
    return this.wanted.filter((b) => this.parts.has(b)).length;
  }

  /** Просит поток и повторяет просьбу. Ошибка отправки просьбы не страшна: через две секунды будет следующая. */
  start() {
    this.stop();
    const ask = () => void this.send(ASK).catch((e) => this.log(`# ask ${(e as Error).message}`));
    this.timer = setInterval(ask, ASK_EVERY);
    ask();
  }

  /** Зовите и при обрыве связи: запись, которая ждёт поток, сразу закончится ошибкой. */
  stop() {
    clearInterval(this.timer);
    this.waiting?.fail(new ReplyTimeout('stream stopped'));
  }

  onBytes(chunk: Uint8Array) {
    for (const { base, words, raw } of this.reader.push(chunk)) {
      const at = Date.now();
      const text = hex(raw);
      const had = this.parts.get(base);
      words.forEach((w, k) => (this.words[base + k] = w));
      this.parts.set(base, { tick: ++this.tick, at, raw: text });
      this.heard = at;
      if (DATA.every((b) => this.parts.has(b))) this.liveAt = Math.min(...DATA.map((b) => this.parts.get(b)!.at));
      if (this.worth(base, had?.raw, text)) this.log(`< ${text}`);
      this.waiting?.wake();
    }
  }

  /** Настройки пишем при первом приходе и при изменении, данные раз в 30 кадров, во время записи всё подряд. */
  private worth(base: number, had: string | undefined, text: string) {
    if (this.busy || !had) return true;
    if (!MOVING.has(base)) return had !== text;
    if (++this.skipped < 30) return false;
    this.skipped = 0;
    return true;
  }

  private async send(bytes: Uint8Array) {
    this.log(`> ${hex(bytes)}`);
    await this.output(bytes);
  }

  values(): Settings | null {
    return this.count < this.need ? null : this.table.unpack((a) => this.words[a]);
  }

  live(): FardriverLive | null {
    if (!LIVE.every((b) => this.parts.has(b))) return null;
    const w = this.words;
    const signed = (a: number) => (w[a] << 16) >> 16;
    const amps = (a: number, b: number, c: number) => 1.953125 * Math.sqrt((a << 16) | (b << 8) | c);
    const charge = w[0xf5] >> 8;
    const sensor = this.parts.has(baseOf(this.table.addresses(['fd_temp_sensor'])[0])) ? this.table.unpack((a) => w[a]).fd_temp_sensor : 0;
    return {
      volts: signed(0xe8) / 10,
      batteryAmps: signed(0xea) / 4,
      motorAmps: Math.max(amps(w[0xf0] & 255, w[0xf0] >> 8, w[0xf1] & 255), amps(w[0xf1] >> 8, w[0xf2] & 255, w[0xf2] >> 8)),
      rpm: signed(0xe5),
      tMos: signed(0xdb),
      tMotor: sensor ? signed(0xf4) : undefined,
      charge: charge <= 100 ? charge : undefined,
      gear: (w[0xe2] >> 2) & 3,
      brake: w[0xe3] >> 15 === 1,
      faults: Array.from({ length: 15 }, (_, i) => i).filter((i) => (w[0xe3] >> i) & 1),
    };
  }

  about(): FardriverAbout | null {
    if (this.count < this.need) return null;
    const w = this.words;
    const text = (from: number, n: number) => {
      const codes = Array.from({ length: n * 2 }, (_, i) => (i % 2 ? w[from + (i >> 1)] >> 8 : w[from + (i >> 1)] & 255));
      return codes.every((c) => c > 32 && c < 127) ? String.fromCharCode(...codes) : undefined;
    };
    const customer = text(0x20, 1);
    const maxBattery = w[0x63] / 4;
    const volts = Math.round(this.table.unpack((a) => w[a]).fd_rated_voltage);
    const [hard, soft] = [w[0x86] >> 8, w[0x87] & 255];
    const [year, month, day, hour, minute, second] = [0x22, 0x23, 0x24].flatMap((a) => [w[a] & 255, w[a] >> 8]);
    return {
      serial: text(0xa1, 10),
      customer,
      model: customer && maxBattery ? `${customer}${volts}V${Math.round(maxBattery)}A` : undefined,
      firmware: [hard, soft].every((c) => c > 32 && c < 127) ? String.fromCharCode(hard, soft) + (w[0x87] >> 8) : undefined,
      maxBattery,
      maxMotor: w[0x64] / 4,
      savedAt: month >= 1 && month <= 12 && day >= 1 && day <= 31 && hour < 24 && minute < 60 && second < 60 ? new Date(2000 + year, month - 1, day, hour, minute, second) : undefined,
    };
  }

  /** Ждёт, пока каждая из частей придёт заново, позже кадра с номером since. */
  private newer(bases: number[], since: number, seen: (count: number) => void = () => {}): Promise<void> {
    return new Promise((resolve, reject) => {
      const from = Date.now();
      let last = 0;
      const end = (finish: () => void) => {
        clearInterval(timer);
        this.waiting = undefined;
        finish();
      };
      const wake = () => {
        const count = bases.filter((b) => (this.parts.get(b)?.tick ?? 0) > since).length;
        if (count > last) seen((last = count));
        if (count === bases.length) end(resolve);
      };
      const fail = (e: Error) => end(() => reject(e));
      const timer = setInterval(() => {
        const now = Date.now();
        if (now - Math.max(from, this.heard) > SILENCE || now - from > ROUND_LIMIT) fail(new ReplyTimeout('no new parts'));
      }, 200);
      this.waiting = { wake, fail };
    });
  }

  /** stopped() смотрит live(), поэтому сначала ждём свежие данные. */
  private async still(stopped: () => Promise<void>) {
    await this.newer(DATA, this.tick);
    await stopped();
  }

  /** Одно слово. Разрешены адреса параметров, которые можно менять, и команда сохранения. */
  private async put(addr: number, word: number) {
    const open = this.table.addresses(this.table.params.filter((p) => !p.readonly).map((p) => p.key));
    if (!open.includes(addr) && !(addr === SAVE.addr && word === SAVE.word)) throw new Error(`address 0x${addr.toString(16)} is closed`);
    const body = Uint8Array.of(0xaa, 0xc6, addr, addr, word & 255, word >> 8);
    const sum = crc(body);
    await this.send(Uint8Array.of(...body, sum & 255, sum >> 8));
  }

  private async alone<T>(sent: Settings, job: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('already writing');
    const bad = this.table.refused(sent);
    if (bad.length || !Object.keys(sent).length) throw new Error(`cannot write: ${bad.join(' ') || 'nothing to send'}`);
    this.busy = true;
    try {
      return await job();
    } finally {
      this.busy = false;
    }
  }

  /**
   * Свежий круг, сравнение с was, по кадру на адрес, сверка по новым частям, сохранение.
   * Сохраняем, только если пришло всё отправленное и ничего другого не изменилось. Иначе saved: false,
   * и контроллер вернётся к прежним числам, когда снимут питание.
   * was: числа, которые человек видел в сравнении. sending зовём перед первым кадром: с этой секунды исход неизвестен до сверки.
   */
  write(o: {
    sent: Settings;
    was: Settings;
    stopped(): Promise<void>;
    sending(before: Settings): Promise<void>;
    checking(): void;
    seen(count: number): void;
  }): Promise<Written> {
    const { sent, stopped } = o;
    return this.alone(sent, async () => {
      await this.newer([...this.wanted, ...LIVE], this.tick);
      const before = this.values()!;
      if (differs(o.was, before).length) throw new Moved(before);
      let first = true;
      for (const addr of this.table.addresses(Object.keys(sent))) {
        await this.still(stopped);
        if (first) await o.sending(before);
        first = false;
        await this.put(addr, this.table.patch(addr, this.words[addr], sent));
      }
      let since = this.tick;
      o.checking();
      let done: Checked;
      for (let round = 1; ; round++) {
        await this.newer(this.wanted, since, round === 1 ? o.seen : undefined);
        done = check(sent, before, this.values()!);
        if (!done.missed.length || round === ROUNDS) break;
        since = this.tick;
      }
      return done.missed.length || done.extra.length ? { ...done, saved: false } : this.keep(sent, before, stopped);
    });
  }

  /** После обрыва: сверяет числа заново и сохраняет, только если в контроллере всё отправленное. */
  save(sent: Settings, stopped: () => Promise<void>): Promise<Written> {
    return this.alone(sent, async () => {
      await this.newer(this.wanted, this.tick);
      const now = this.values()!;
      const done = check(sent, now, now);
      return done.missed.length ? { ...done, saved: false } : this.keep(sent, now, stopped);
    });
  }

  private async keep(sent: Settings, before: Settings, stopped: () => Promise<void>): Promise<Written> {
    await this.still(stopped);
    await this.put(SAVE.addr, SAVE.word);
    await this.newer(this.wanted, this.tick);
    const done = check(sent, before, this.values()!);
    return { ...done, saved: !done.missed.length };
  }
}
