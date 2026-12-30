import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { compareCopy, copyOf, shareCopy, useCopies, when } from '../../copies';
import { t } from '../../i18n';
import { useLook } from '../../prefs';
import { edit, rulesFor, useTune } from '../../tune';
import { skipped } from '../../tune/job';
import { C } from '../../ui/colors';
import { Text } from '../../ui/kit';
import { Card, Danger, Hint, Main, say, Section, Spare, SubScreen } from '../../ui/parts';
import { show } from '../../ui/sheets';

export default function CopyScreen() {
  useLook();
  const { id } = useLocalSearchParams<{ id: string }>();
  useCopies();
  const c = copyOf(id);
  const tune = useTune();
  const router = useRouter();
  const [whole, setWhole] = useState(false);
  if (!c) return null;
  const own = rulesFor(c.version);
  const diff = tune && compareCopy(c, tune);
  const keys = Object.keys(diff?.values ?? {});
  const restore = () => {
    edit(diff!.values);
    skipped.set({ id: tune!.id, names: diff!.skipped.map((k) => own.name(own.at(k)).toLowerCase()) });
    router.push('/compare');
  };
  const share = () => shareCopy(c).catch(() => say(t.shareFailed));
  return (
    <SubScreen
      title={when(c.at)}
      sub={`${c.name}, ${c.model} ${c.version}`}
      foot={
        <>
          {tune ? keys.length > 0 && <Main onPress={restore}>{t.restoreN(keys.length)}</Main> : <Main onPress={() => router.navigate('/')}>{t.connectController}</Main>}
          <Spare icon="share" onPress={() => void share()}>{t.sendFile}</Spare>
        </>
      }
    >
      {diff && !keys.length && <Text className="text-base px-1" style={{ color: C.soft }}>{t.copyEqual}</Text>}
      {diff && keys.length > 0 && (
        <Section name={t.nowAndCopy}>
          <Card>
            {keys.map((k, i) => (
              <View key={k} accessible className={`px-4 py-3 ${i ? 'border-t border-separator' : ''}`}>
                <Text className="text-[15px]" style={{ color: C.soft }}>{tune.r.full(tune.r.at(k))}</Text>
                <Text className="text-lg leading-[26px]" style={{ color: C.muted }}>
                  {tune.r.show(tune.r.at(k), tune.now[k])}  →  <Text className="font-medium text-lg">{tune.r.show(tune.r.at(k), diff.values[k])}</Text>
                </Text>
              </View>
            ))}
          </Card>
        </Section>
      )}
      {diff && diff.skipped.length > 0 && <Hint>{t.notCarried(diff.skipped.map((k) => own.name(own.at(k)).toLowerCase()).join(', '))}</Hint>}
      {whole || !diff ? (
        own.groups.map((g) => (
          <Section key={g.key} name={own.group(g.key)}>
            <Card>
              {own.params.filter((p) => p.group === g.key).map((p, i) => (
                <View key={p.key} accessible className={`flex-row justify-between gap-3 px-4 py-3 ${i ? 'border-t border-separator' : ''}`}>
                  <Text className="flex-1 text-base text-muted">{own.name(p)}</Text>
                  <Text className="font-medium text-base max-w-[50%] text-right">{own.show(p, c.values[p.key])}</Text>
                </View>
              ))}
            </Card>
          </Section>
        ))
      ) : (
        <Spare onPress={() => setWhole(true)}>{t.copyAll}</Spare>
      )}
      <Danger onPress={() => show({ kind: 'remove', copy: c.id })}>{t.removeCopy}</Danger>
    </SubScreen>
  );
}
