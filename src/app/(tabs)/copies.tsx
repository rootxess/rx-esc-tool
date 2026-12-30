import { useRouter } from 'expo-router';
import { View } from 'react-native';
import { compareCopy, saveCopy, useCopies, when } from '../../copies';
import { t } from '../../i18n';
import { useLook } from '../../prefs';
import { useSession } from '../../session';
import { useTune } from '../../tune';
import { Text } from '../../ui/kit';
import { Card, Hint, Main, Row, say } from '../../ui/parts';
import { Screen, Who } from '../../ui/screen';

export default function Copies() {
  useLook();
  const list = useCopies();
  const tune = useTune();
  const router = useRouter();
  const joined = useSession((s) => s.phase === 'ready' || s.phase === 'lost');
  const lost = useSession((s) => s.phase === 'lost');
  const far = useSession((s) => s.kind === 'fardriver');
  const read = useSession((s) => s.reads[s.active]);
  return (
    <Screen title={t.copies} right={joined && <Who old={lost} />}>
      <View className="gap-[18px]">
        <Main off={!tune} onPress={() => saveCopy() && say(t.copySaved)}>{t.saveCopy}</Main>
        {!tune && <Hint>{joined && read ? t.copyShut : t.copyNeeds}</Hint>}
        {list.length ? (
          <Card>
            {list.map((c, i) => {
              const diff = tune && compareCopy(c, tune);
              const n = diff ? Object.keys(diff.values).length : 0;
              const note = [c.name, diff ? (n ? t.diffs(n) : t.copySame) : `${c.model} ${c.firmware}`].join(', ');
              return <Row key={c.id} first={!i} name={when(c.at)} note={note} onPress={() => router.push(`/copy/${c.id}`)} />;
            })}
          </Card>
        ) : (
          <View className="px-1">
            <Text className="font-semibold text-xl">{t.copyNone}</Text>
            <Text className="text-sm text-muted mt-1">{far ? t.copyNoneFar : t.copyNoneNote}</Text>
          </View>
        )}
        {list.length > 0 && <Hint>{t.copyFoot}</Hint>}
      </View>
    </Screen>
  );
}
