/** Блок настроек FTESC: маркер и поля подряд. Порядок и типы лежат в data/flipsky-<версия>-wire.json. */
export type FieldType = 'u8' | 's8' | 'u16' | 's16' | 'u32' | 's32' | 'f32';
export type Block = 'motor' | 'control';
export type Wire = Record<Block, { marker: string; fields: [key: string, type: FieldType, mul: number][] }>;
export type Param = {
  key: string;
  block: Block;
  group: string;
  name: string;
  en: string;
  unit: string;
  hint: string;
  type: 'number' | 'enum' | 'bool';
  min?: number;
  max?: number;
  step?: number;
  scale?: number;
  options?: string[];
  optionsEn?: string[];
  default: number;
  /** Программа Flipsky это поле показывает, но менять не даёт. */
  readonly?: boolean;
  /** Шаг, с которым число лежит в контроллере. Другое число он не примет. */
  grain?: number;
  /** Сколько знаков после запятой показывать. */
  digits?: number;
};
export type Settings = Record<string, number>;

const SIZE: Record<FieldType, number> = { u8: 1, s8: 1, u16: 2, s16: 2, u32: 4, s32: 4, f32: 4 };
const GET: Record<FieldType, (v: DataView, i: number) => number> = {
  u8: (v, i) => v.getUint8(i),
  s8: (v, i) => v.getInt8(i),
  u16: (v, i) => v.getUint16(i),
  s16: (v, i) => v.getInt16(i),
  u32: (v, i) => v.getUint32(i),
  s32: (v, i) => v.getInt32(i),
  f32: (v, i) => v.getFloat32(i),
};
const SET: Record<FieldType, (v: DataView, i: number, x: number) => void> = {
  u8: (v, i, x) => v.setUint8(i, x),
  s8: (v, i, x) => v.setInt8(i, x),
  u16: (v, i, x) => v.setUint16(i, x),
  s16: (v, i, x) => v.setInt16(i, x),
  u32: (v, i, x) => v.setUint32(i, x),
  s32: (v, i, x) => v.setInt32(i, x),
  f32: (v, i, x) => v.setFloat32(i, x),
};
/** Половина от нуля, как в программе Flipsky. */
const whole = (x: number) => (x >= 0 ? Math.floor(x + 0.5) : -Math.floor(-x + 0.5));

export class SettingsTable {
  readonly wire: Wire;
  readonly params: Param[];
  readonly byKey: Map<string, Param>;

  constructor(wire: Wire, params: Param[]) {
    this.wire = wire;
    this.params = params;
    this.byKey = new Map(params.map((p) => [p.key, p]));
  }

  size(block: Block) {
    return 4 + this.wire[block].fields.reduce((n, [, type]) => n + SIZE[type], 0);
  }

  private scale(key: string) {
    return this.byKey.get(key)?.scale ?? 1;
  }

  /** Числа в единицах экрана. Чужой маркер или длина: ошибка, таблица не подходит. */
  unpack(block: Block, bytes: Uint8Array): Settings {
    const { marker, fields } = this.wire[block];
    const got = Array.from(bytes.slice(0, 4), (x) => x.toString(16).padStart(2, '0')).join('');
    if (got.toUpperCase() !== marker) throw new Error(`${block}: marker ${got}, expected ${marker}`);
    if (bytes.length !== this.size(block)) throw new Error(`${block}: length ${bytes.length}, expected ${this.size(block)}`);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const out: Settings = {};
    let i = 4;
    for (const [key, type, mul] of fields) {
      out[key] = (GET[type](view, i) / mul) * this.scale(key);
      i += SIZE[type];
    }
    return out;
  }

  pack(block: Block, values: Settings): Uint8Array {
    const out = new Uint8Array(this.size(block));
    new DataView(out.buffer).setUint32(0, parseInt(this.wire[block].marker, 16));
    return this.patch(block, out, values);
  }

  /** Копия блока, где изменены только поля из changes. Остальные байты те, что прислал контроллер. */
  patch(block: Block, bytes: Uint8Array, changes: Settings): Uint8Array {
    const out = Uint8Array.from(bytes);
    const view = new DataView(out.buffer);
    let i = 4;
    for (const [key, type, mul] of this.wire[block].fields) {
      if (key in changes) {
        const x = changes[key] / this.scale(key);
        SET[type](view, i, type === 'f32' ? x : whole(x * mul));
      }
      i += SIZE[type];
    }
    return out;
  }

  /** Число таким, каким его вернёт контроллер: у целых полей лишние знаки пропадут. */
  fit(key: string, x: number): number {
    const p = this.byKey.get(key)!;
    const blank = this.pack(p.block, Object.fromEntries(this.wire[p.block].fields.map(([k]) => [k, 0])));
    return Number(this.unpack(p.block, this.patch(p.block, blank, { [key]: x }))[key].toPrecision(7));
  }

  /** Прочитанный блок собирается обратно байт в байт. Не совпало: писать таким блоком нельзя. */
  matches(block: Block, bytes: Uint8Array): boolean {
    const back = this.pack(block, this.unpack(block, bytes));
    return back.every((x, i) => x === bytes[i]);
  }

  /**
   * Поля вне пределов таблицы: признак чужой раскладки или испорченного чтения.
   * Заводское число допустимо всегда: у номеров CAN это 0 при пределе от 1.
   */
  outside(values: Settings): string[] {
    return this.params
      .filter((p) => {
        const x = values[p.key];
        const lo = p.min ?? 0;
        const hi = p.max ?? (p.options?.length ? p.options.length - 1 : Infinity);
        const gap = 1e-5 * Math.max(1, Math.abs(x));
        return x !== p.default && !(x >= lo - gap && x <= hi + gap);
      })
      .map((p) => p.key);
  }
}
