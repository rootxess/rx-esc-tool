import { frame, FrameReader, hex } from './frame.ts';
import type { Block } from './settings.ts';

/** Только чтение: ask() пропускает лишь эти команды. Мотора, сброса и прошивки в приложении нет. */
export const CMD = {
  telemetry: 0x00,
  motorSettings: 0x09,
  controlSettings: 0x0a,
  adc: 0x0e,
  toCan: 0x10,
  version: 0x11,
  canList: 0x1e,
} as const;
const READ_ONLY = new Set<number>(Object.values(CMD));
/** Запись обоих блоков. 0x07 пишет только блок мотора, отдельной записи управления нет. */
const WRITE_SETTINGS = 0x1b;

export type Telemetry = {
  id: number;
  fault: number;
  volts: number;
  batteryAmps: number;
  motorAmps: number;
  erpm: number;
  /** Доля от -1 до 1. */
  duty: number;
  tMos: number;
  tMotor: number;
  /** Загрузка процессора, %. */
  load: number;
  angle: number;
};
/** Вольты ручки газа и тормоза. */
export type Throttle = { gas: number; brake: number };
export type Version = { major: number; minor: number; model: string };

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.length);

export function parseTelemetry(p: Uint8Array): Telemetry {
  if (p.length < 29) throw new Error(`telemetry: length ${p.length}`);
  const v = view(p);
  return {
    id: v.getUint8(1),
    fault: v.getUint8(2),
    volts: v.getInt16(3) / 100,
    batteryAmps: v.getInt32(5) / 1e6,
    motorAmps: v.getInt32(9) / 1e6,
    erpm: v.getInt32(13),
    duty: v.getInt16(17) / 1e4,
    tMos: v.getInt16(19) / 100,
    tMotor: v.getInt16(21) / 100,
    load: v.getInt16(23) / 100,
    angle: v.getInt32(25) / 1e6,
  };
}

export function parseThrottle(p: Uint8Array): Throttle {
  if (p.length < 25) throw new Error(`throttle: length ${p.length}`);
  return { gas: view(p).getInt32(1) / 1e6, brake: view(p).getInt32(5) / 1e6 };
}

export function parseVersion(p: Uint8Array): Version {
  if (p.length < 5) throw new Error(`version: length ${p.length}`);
  const end = p.indexOf(0, 4);
  const name = p.slice(4, end < 0 ? p.length : end);
  return { major: p[1], minor: p[2], model: String.fromCharCode(...name) };
}

export class ReplyTimeout extends Error {}

type Waiting = { code: number; done: (p: Uint8Array) => void; fail: (e: Error) => void };

/** Один запрос за раз: ответ узнаём по номеру команды. */
export class FlipskyClient {
  private reader = new FrameReader();
  private waiting: Waiting | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  private write: (bytes: Uint8Array) => Promise<void>;
  private log: (line: string) => void;

  constructor(write: (bytes: Uint8Array) => Promise<void>, log: (line: string) => void = () => {}) {
    this.write = write;
    this.log = log;
  }

  get dropped() {
    return this.reader.dropped;
  }

  onBytes(chunk: Uint8Array) {
    for (const p of this.reader.push(chunk)) {
      this.log(`< ${hex(p)}`);
      if (this.waiting?.code === p[0]) this.waiting.done(p);
    }
  }

  /** Связь пропала: ответа не будет, ждать его незачем. */
  stop() {
    this.waiting?.fail(new ReplyTimeout('link is gone'));
  }

  /** can: номер контроллера за шиной CAN. Без него отвечает тот, к которому подключён Bluetooth. */
  ask(code: number, can?: number, timeout = 1000, tries = 3): Promise<Uint8Array> {
    if (!READ_ONLY.has(code)) return Promise.reject(new Error(`command ${code} is not read-only`));
    return this.line([code], can, timeout, tries);
  }

  /** Блоки собирает SettingsTable. Повтора нет: дошла ли запись, покажет только чтение. */
  writeSettings(blocks: Record<Block, Uint8Array>, can?: number, timeout = 3000): Promise<Uint8Array> {
    return this.line([WRITE_SETTINGS, ...blocks.motor, ...blocks.control], can, timeout, 1);
  }

  private line(body: number[], can: number | undefined, timeout: number, tries: number): Promise<Uint8Array> {
    const info = Uint8Array.from(can === undefined ? body : [CMD.toCan, can, ...body]);
    const run = this.queue.then(async () => {
      for (let n = 1; ; n++) {
        try {
          return await this.once(info, body[0], timeout);
        } catch (e) {
          if (!(e instanceof ReplyTimeout) || n >= tries) throw e;
        }
      }
    });
    this.queue = run.catch(() => {});
    return run;
  }

  private async once(info: Uint8Array, code: number, timeout: number): Promise<Uint8Array> {
    this.reader.reset();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reply = new Promise<Uint8Array>((done, fail) => {
      this.waiting = { code, done, fail };
      timer = setTimeout(() => fail(new ReplyTimeout(`no reply to ${hex(info)}`)), timeout);
    });
    reply.catch(() => {});
    try {
      this.log(`> ${hex(info)}`);
      await this.write(frame(info));
      return await reply;
    } finally {
      clearTimeout(timer);
      this.waiting = null;
    }
  }
}
