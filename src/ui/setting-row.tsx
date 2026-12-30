import type { Param } from '../protocol/settings';
import type { Tune } from '../tune';
import { t } from '../i18n';
import { C } from './colors';
import { Row } from './parts';
import { show } from './sheets';

/** away: строка вне своей группы, одинаковые названия различаем. */
export function SettingRow({ tune: { r, now, draft, value }, p, first, away }: { tune: Tune; p: Param; first: boolean; away?: boolean }) {
  const fresh = p.key in draft;
  const note = [away ? r.group(p.group) : '', fresh ? t.was(r.show(p, now[p.key])) : ''].filter(Boolean).join(', ');
  return (
    <Row
      first={first}
      name={away ? r.full(p) : r.name(p)}
      note={note}
      value={r.show(p, value(p.key))}
      valueColor={fresh ? C.fresh : undefined}
      icon={r.locked(p.key) ? 'lock' : 'chevron-right'}
      onPress={() => show({ kind: 'edit', key: p.key })}
    />
  );
}
