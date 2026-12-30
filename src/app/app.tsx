import { useRouter } from 'expo-router';
import { Linking, View } from 'react-native';
import { t } from '../i18n';
import { applyBackground } from '../look';
import { prefs, useLook } from '../prefs';
import { leave, serialInLog, session } from '../session';
import { speedReady } from '../trip';
import { checkUpdate, useUpdate, version } from '../update';
import { sendLog } from '../ui/home';
import { Card, Flip, Hint, Row, say, Section, Segments, SubScreen } from '../ui/parts';

const GROUP_URL = 'https://t.me/rootxess_project/6';

export default function App() {
  useLook();
  const p = prefs.use((s) => s);
  const { stage, release } = useUpdate();
  const router = useRouter();
  const ready = speedReady();
  const forget = () => {
    if (session().device?.id === p.last?.id) void leave();
    prefs.set({ last: null });
    say(t.forgotten);
  };
  const out = stage === 'out' || stage === 'load' || stage === 'ready';
  const update = {
    idle: [t.updateNone, ''], check: [t.updateChecking, ''], last: [t.updateNone, t.updateLast], none: [t.updateNone, t.updateNoPage], offline: [t.updateNone, t.updateFail],
    out: [t.updateOut(release?.version ?? ''), t.updateOutNote], load: [t.updateOut(release?.version ?? ''), t.updateOutNote], ready: [t.updateOut(release?.version ?? ''), t.updateOutNote],
  }[stage];
  return (
    <SubScreen title={t.app} sub={t.versionIs(version)}>
      <Section name={t.background}>
        <Segments label={t.background} value={p.black ? 'black' : 'graphite'} options={[['graphite', t.graphite], ['black', t.black]]} onChange={(k) => (prefs.set({ black: k === 'black' }), applyBackground())} />
        <View className="mt-2.5"><Hint>{t.blackNote}</Hint></View>
      </Section>
      <Section name={t.language}>
        <Segments label={t.language} value={p.lang} options={[['ru', 'Русский'], ['en', 'English']]} onChange={(lang) => prefs.set({ lang })} />
      </Section>
      {p.lang === 'ru' && (
        <Section name={t.terms}>
          <Segments label={t.terms} value={p.terms} options={[['ru', t.termsRu], ['en', 'English']]} onChange={(terms) => prefs.set({ terms })} />
          <View className="mt-2.5"><Hint>{t.termsNote}</Hint></View>
        </Section>
      )}
      <Section name={t.data}>
        <Card><Row first name={t.speed} note={ready ? t.speedSeen : t.speedNeeds} value={ready ? (p.miles ? t.mph : t.kmh) : t.notSet} onPress={() => router.push('/speed')} /></Card>
      </Section>
      <Section name={t.link}>
        <Card>
          <Flip first name={t.auto} note={t.autoNote} on={p.auto} onChange={(auto) => prefs.set({ auto })} />
          {p.last && <Row name={t.forget(p.last.name)} note={t.forgetNote} icon="trash" onPress={forget} />}
        </Card>
      </Section>
      <Section name={t.phoneHead}>
        <Card>
          <Flip first name={t.awake} note={t.awakeNote} on={p.awake} onChange={(awake) => prefs.set({ awake })} />
          <Flip name={t.buzz} note={t.buzzNote} on={p.buzz} onChange={(buzz) => prefs.set({ buzz })} />
        </Card>
      </Section>
      <Section name={t.update}>
        <Card><Row first name={update[0]} note={update[1]} onPress={() => (out ? router.push('/update') : void checkUpdate())} /></Card>
      </Section>
      <Section name={t.help}>
        <Card>
          <Row first name={t.sendLog} note={`${t.sendLogNote} ${t.logHas(serialInLog())}`} icon="share" onPress={() => void sendLog()} />
          <Row name={t.telegram} note={t.telegramNote} icon="external-link" onPress={() => void Linking.openURL(GROUP_URL)} />
        </Card>
      </Section>
    </SubScreen>
  );
}
