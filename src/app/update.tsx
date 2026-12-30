import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { num, t } from '../i18n';
import { useLook } from '../prefs';
import { useSession } from '../session';
import { useJob } from '../tune/job';
import { checkUpdate, fileOf, installUpdate, loadUpdate, stopUpdate, useUpdate, version } from '../update';
import { C } from '../ui/colors';
import { Text } from '../ui/kit';
import { Card, Main, Section, Spare, SubScreen } from '../ui/parts';

const mb = (x: number) => num(x / 1e6, 1);

export default function Update() {
  useLook();
  const { stage, release, got, broken } = useUpdate();
  useJob();
  useSession((s) => s.liveAt);
  const [stop, setStop] = useState(false);
  useEffect(() => {
    if (!release) void checkUpdate();
  }, []);
  if (!release) return <SubScreen title={t.update} sub={t.updateInstalled(version)}><Text className="text-base px-1">{stage === 'offline' ? t.updateFail : stage === 'last' ? t.updateLast : stage === 'none' ? t.updateNoPage : t.updateChecking}</Text></SubScreen>;
  const file = fileOf(release);
  const text = stage === 'load' ? t.updateGot(mb(got), mb(file.size)) : stage === 'ready' ? (file.kind === 'apk' ? t.updateReadyApk : t.updateReadyScreens) : broken ? t.updateBroken : t.updateSize(mb(file.size));
  const install = async () => setStop(!(await installUpdate()));
  return (
    <SubScreen
      title={t.updateHead(release.version)}
      sub={t.updateInstalled(version)}
      foot={
        stage === 'load' ? <Spare onPress={stopUpdate}>{t.cancel}</Spare> : stage === 'ready' ? <Main onPress={() => void install()}>{t.updateInstall}</Main> : <Main onPress={() => void loadUpdate()}>{t.updateGet}</Main>
      }
    >
      {release.news.length > 0 && <Section name={t.updateNews}>
        <Card>{release.news.map((x, i) => <View key={x} className={`px-4 py-3.5 ${i ? 'border-t border-separator' : ''}`}><Text className="text-base leading-[22px]">{x}</Text></View>)}</Card>
      </Section>}
      <Text accessibilityLiveRegion="polite" className="text-base leading-[23px] px-1" style={{ color: broken ? C.stop : C.soft }}>{text}</Text>
      {stop && <Text accessibilityRole="alert" className="text-base leading-[23px] px-1" style={{ color: C.warn }}>{t.updateRide}</Text>}
      {stage === 'load' && (
        <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: file.size, now: got }} className="h-2 rounded-full bg-default overflow-hidden">
          <View className="h-2 rounded-full bg-foreground" style={{ width: `${Math.min(100, (100 * got) / file.size)}%` }} />
        </View>
      )}
    </SubScreen>
  );
}
