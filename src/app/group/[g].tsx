import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { t } from '../../i18n';
import { useLook } from '../../prefs';
import { useSession } from '../../session';
import { nameOf, useTune } from '../../tune';
import { C } from '../../ui/colors';
import { Text } from '../../ui/kit';
import { Card, SubScreen } from '../../ui/parts';
import { Banners, DraftBar, useDraftCount } from '../../ui/screen';
import { SettingRow } from '../../ui/setting-row';

export default function Group() {
  useLook();
  const { g } = useLocalSearchParams<{ g: string }>();
  const tune = useTune();
  const many = useSession((s) => s.ids.length > 1);
  const drafted = useDraftCount();
  if (!tune) return <SubScreen title={t.tuning}><Text className="text-base">{t.tuneOffline}</Text></SubScreen>;
  const here = tune.r.params.filter((p) => p.group === g);
  const note = tune.r.groupNote(g, tune.value);
  return (
    <SubScreen title={tune.r.group(g)} sub={(many ? `${nameOf(tune.id)}, ` : '') + t.settingsOf(here.length)} foot={drafted ? <DraftBar /> : undefined}>
      <Banners />
      {!!note && <View className="rounded-2xl bg-default px-4 py-3"><Text className="text-[15px] leading-[21px]" style={{ color: C.soft }}>{note}</Text></View>}
      <Card>{here.map((p, i) => <SettingRow key={p.key} tune={tune} p={p} first={!i} />)}</Card>
    </SubScreen>
  );
}
