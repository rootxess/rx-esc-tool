import { SettingsTable, type Block, type FieldType, type Param, type Wire } from './settings.ts';

/** Поле старой прошивки: ключ, тип, множитель и то, чем оно отличается от поля 1.7. */
export type Older = Record<string, Record<Block, [string, FieldType, number, Partial<Param>?][]>>;
export const NEWEST = '1.7';

/** Таблица на каждую прошивку, которую знаем: порядок полей, пределы и варианты у них свои. */
export function buildTables(params: Param[], wire: Wire, older: Older): Record<string, SettingsTable> {
  const base = new Map(params.map((p, i) => [p.key, { ...p, at: i }]));
  const out: Record<string, SettingsTable> = { [NEWEST]: new SettingsTable(wire, params) };
  for (const [name, blocks] of Object.entries(older)) {
    const side = (b: Block) => ({ marker: wire[b].marker, fields: blocks[b].map(([key, type, mul]) => [key, type, mul] as [string, FieldType, number]) });
    const own = [...blocks.motor, ...blocks.control]
      .map(([key, , , diff], i) => ({ at: params.length + i, ...base.get(key), ...diff, key }) as Param & { at: number })
      .sort((a, b) => a.at - b.at)
      .map(({ at, ...p }) => p as Param);
    out[name] = new SettingsTable({ motor: side('motor'), control: side('control') }, own);
  }
  return out;
}
