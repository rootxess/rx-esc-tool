import { useRouter } from 'expo-router';
import { useDeferredValue, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { t } from '../../i18n';
import { useLook } from '../../prefs';
import { readAgain, useSession } from '../../session';
import { skipped, useTune, type Tune } from '../../tune';
import { C } from '../../ui/colors';
import { ReadOnly } from '../../ui/home';
import { Icon, Text } from '../../ui/kit';
import { Card, IconButton, Main, NotCarried, Row, Section } from '../../ui/parts';
import { Screen, Who } from '../../ui/screen';
import { SettingRow } from '../../ui/setting-row';
import { show } from '../../ui/sheets';

export default function SettingsScreen() {
  useLook();
  const tune = useTune();
  const joined = useSession((s) => s.phase === 'ready' || s.phase === 'lost');
  const lost = useSession((s) => s.phase === 'lost');
  const read = useSession((s) => s.reads[s.active]);
  const router = useRouter();
  return (
    <Screen bar title={t.tuning} right={joined && <Who old={lost} />}>
      {tune ? (
        <Browse tune={tune} />
      ) : joined && read ? (
        <ReadOnly />
      ) : joined ? (
        <>
          <Text className="font-semibold text-xl">{t.tuneReading}</Text>
          <View className="mt-5"><Main onPress={() => void readAgain()}>{t.readAgain}</Main></View>
        </>
      ) : (
        <>
          <Text className="font-semibold text-xl">{t.tuneOffline}</Text>
          <Text className="text-sm text-muted mt-1">{t.tuneOfflineNote}</Text>
          <View className="mt-5"><Main onPress={() => router.navigate('/')}>{t.start}</Main></View>
        </>
      )}
    </Screen>
  );
}

function Browse({ tune }: { tune: Tune }) {
  const { r, now, draft, value } = tune;
  const [query, setQuery] = useState('');
  const router = useRouter();
  const many = useSession((s) => s.ids.length > 1);
  const kept = skipped.use((s) => s);
  const q = useDeferredValue(query.trim());
  const found = q ? r.search(q) : [];
  const changed = (g: string) => Object.keys(draft).filter((k) => r.at(k).group === g).length;
  return (
    <View className="gap-5">
      <View className="flex-row items-center h-12 rounded-[14px] bg-default pl-3.5 gap-2">
        <Icon name="search" size={20} color={C.muted} />
        <TextInput value={query} onChangeText={setQuery} accessibilityLabel={t.findAmong(r.params.length)} placeholder={t.findAmong(r.params.length)} placeholderTextColor={C.muted} autoCorrect={false} returnKeyType="search" textAlignVertical="center" className="flex-1 h-full p-0 font-normal text-[16px] text-foreground" style={{ includeFontPadding: false }} />
        {!!query && <IconButton clear icon="close" size={18} name={t.eraseSearch} onPress={() => setQuery('')} />}
      </View>
      {kept.id === tune.id && <NotCarried {...kept} />}
      {q ? (
        <Section name={found.length ? t.foundN(found.length) : t.nothing(q)}>
          {found.length > 0 && <Card>{found.map((p, i) => <SettingRow key={p.key} tune={tune} p={p} first={!i} away />)}</Card>}
        </Section>
      ) : (
        <>
          <Section name={t.popular}>
            <View className="flex-row flex-wrap justify-between gap-y-2">
              {r.popular.map((k) => {
                const p = r.at(k);
                const fresh = k in draft;
                return (
                  <Pressable key={k} accessibilityRole="button" onPress={() => show({ kind: 'edit', key: k })} className="w-[48.8%] min-h-[78px] rounded-[20px] bg-surface px-3.5 py-3 active:opacity-70">
                    <Text className="text-sm text-muted">{r.name(p)}</Text>
                    <View className="flex-row flex-wrap items-baseline gap-x-2 mt-0.5">
                      <Text className="font-medium text-[22px] leading-[27px]" style={{ color: fresh ? C.fresh : C.fg }}>{r.show(p, value(k))}</Text>
                      {fresh && <Text className="text-sm text-muted">{t.was(r.show(p, now[k]))}</Text>}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </Section>
          {r.blocks.map((b) => (
            <Section key={b.key} name={{ motor: t.motor, battery: t.batteryBlock, control: t.control }[b.key]}>
              <Card>
                {b.groups.map((g, i) => (
                  <Row key={g.key} first={!i} name={r.group(g.key)} note={r.summary(g.key, value, many)} badge={changed(g.key)} onPress={() => router.push(`/group/${g.key}`)} />
                ))}
              </Card>
            </Section>
          ))}
        </>
      )}
    </View>
  );
}
