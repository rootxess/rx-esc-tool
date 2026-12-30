import { CMD, ReplyTimeout, type FlipskyClient } from './flipsky.ts';
import type { Block, Settings, SettingsTable } from './settings.ts';

export type Blocks = Record<Block, Uint8Array>;
const SOURCE = [['motor', CMD.motorSettings], ['control', CMD.controlSettings]] as const;

/** Блоки контроллера. Не собрались обратно байт в байт: таблица чужая, это ошибка. */
export async function readBlocks(client: FlipskyClient, table: SettingsTable, can?: number, seen: (count: number) => void = () => {}): Promise<Blocks> {
  const out: Partial<Blocks> = {};
  let count = 0;
  for (const [block, code] of SOURCE) {
    const bytes = (await client.ask(code, can, 2500)).slice(1);
    if (!table.matches(block, bytes)) throw new Error(`${block}: rebuilt block differs`);
    out[block] = bytes;
    seen((count += table.wire[block].fields.length));
  }
  return out as Blocks;
}

export const valuesOf = (table: SettingsTable, b: Blocks): Settings => ({ ...table.unpack('motor', b.motor), ...table.unpack('control', b.control) });

const near = (a: number, b: number) => Math.abs(a - b) <= 1e-5 * Math.max(1, Math.abs(a), Math.abs(b));
/** Ключи, где два набора расходятся. */
export const differs = (a: Settings, b: Settings, keys = Object.keys(a)) => keys.filter((k) => k in b && !near(a[k], b[k]));

/** Пока человек сравнивал, числа в контроллере поменялись: писать по старому сравнению нельзя. */
export class Moved extends Error {
  readonly values: Settings;
  constructor(values: Settings) {
    super('settings changed in the controller');
    this.values = values;
  }
}

export type Checked = {
  values: Settings;
  /** Из отправленного: чего в контроллере нет. */
  missed: string[];
  /** Чего не просили, а оно изменилось. */
  extra: string[];
};

export function check(sent: Settings, before: Settings, values: Settings): Checked {
  return { values, missed: differs(sent, values), extra: differs(before, values).filter((k) => !(k in sent)) };
}

/** Номер на CAN могли сменить этой же записью: сначала спрашиваем новый, потом прежний. */
export async function readBack({ client, table, can, sent, seen }: { client: FlipskyClient; table: SettingsTable; can?: number; sent: Settings; seen?: (count: number) => void }): Promise<Blocks> {
  if (can !== undefined && sent.ftesc_id !== undefined) {
    try {
      return await readBlocks(client, table, sent.ftesc_id, seen);
    } catch (e) {
      if (!(e instanceof ReplyTimeout)) throw e;
    }
  }
  return readBlocks(client, table, can, seen);
}

/**
 * Свежее чтение, правка нужных полей, отправка одним блоком, чтение и сверка.
 * was: числа, которые человек видел в сравнении. sending зовём перед самой отправкой: с этой секунды исход неизвестен до сверки.
 */
export async function writeChecked(o: {
  client: FlipskyClient;
  table: SettingsTable;
  can?: number;
  sent: Settings;
  was: Settings;
  stopped(): Promise<void>;
  sending(before: Settings): Promise<void>;
  checking(): void;
  seen(count: number): void;
}): Promise<Checked> {
  const { client, table, can, sent } = o;
  const fresh = await readBlocks(client, table, can);
  const before = valuesOf(table, fresh);
  if (differs(o.was, before).length) throw new Moved(before);
  const blocks: Blocks = { motor: table.patch('motor', fresh.motor, sent), control: table.patch('control', fresh.control, sent) };
  await o.stopped();
  await o.sending(before);
  try {
    await client.writeSettings(blocks, can);
  } catch (e) {
    // Ответ потерялся, а запись могла пройти: решит чтение
    if (!(e instanceof ReplyTimeout)) throw e;
  }
  o.checking();
  return check(sent, before, valuesOf(table, await readBack(o)));
}
