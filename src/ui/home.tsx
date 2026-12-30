import { useRouter } from 'expo-router';
import { Surface } from 'heroui-native/surface';
import { Pressable, View } from 'react-native';
import { saveCopy, when } from '../copies';
import { fault, num, t } from '../i18n';
import { phone } from '../phone';
import { FD, leave, readAgain, serialInLog, shareLog, useSession } from '../session';
import { nameOf, useTune } from '../tune';
import { limitsOf } from '../tune/limits';
import { low } from '../tune/rules';
import { STALE_MS, useNow } from './clock';
import { C } from './colors';
import { Icon, Rows, Text } from './kit';
import { Card, Danger, Dot, Hint, IconButton, Main, Row, say, Section, Spare } from './parts';
import { show, switchTo } from './sheets';


export const sendLog = async () => {
  if (!(await shareLog())) say(t.logFailed);
};

export const LogHas = () => <Hint>{t.logHas(serialInLog())}</Hint>;

export function Home() {
  const live = useSession((s) => s.live);
  const at = useSession((s) => s.liveAt);
  const lost = useSession((s) => s.phase === 'lost');
  const ids = useSession((s) => s.ids);
  const active = useSession((s) => s.active);
  const far = useSession((s) => s.kind === 'fardriver');
  const caps = limitsOf(active);
  const tune = useTune();
  const draft = tune?.draft ?? {};
  const router = useRouter();
  const now = useNow();
  const old = lost || now - at > STALE_MS;
  return (
    <View className="gap-5">
      <Surface className="rounded-3xl p-4">
        <View className="flex-row items-center justify-between">
          <Text maxFontSizeMultiplier={1} className="font-medium text-[40px] leading-[46px] tracking-[-1px]" style={{ color: old ? C.muted : C.fg, fontVariant: ['tabular-nums'] }}>
            {live ? num(live.volts, 1) : '–'}
            <Text className="text-lg text-muted tracking-normal"> {t.v}</Text>
          </Text>
          <Text className="font-medium text-base" style={{ color: old ? C.warn : C.ok }}>{lost ? t.lost : old ? t.silent : t.online}</Text>
        </View>
        <Text className="text-sm mt-1" style={{ color: live?.fault ? C.stop : C.muted }}>{live?.fault ? (live.faults ?? [live.fault]).map((x) => fault(x)[0]).join(', ') : far && caps.battery && caps.motor ? `${t.farLimits(num(caps.battery), num(caps.motor))}. ${t.noFault}` : t.noFault}</Text>
      </Surface>

      <ReadOnly />

      <Section name={t.whatToDo}>
        <Card>
          {far ? <Row first name={t.copyRow} note={t.copyRowNote} onPress={() => saveCopy() && say(t.copySaved)} /> : <Row first name={t.checkThrottle} note={t.checkThrottleNote} onPress={() => router.push('/throttle')} />}
        </Card>
      </Section>

      {ids.length > 1 && (
        <Section name={t.onCan}>
          <Card>
            {ids.map((id, i) => (
              <View key={id} className={`flex-row items-center pr-2 ${i ? 'border-t border-separator' : ''}`}>
                <Pressable accessibilityRole="radio" accessibilityState={{ checked: id === active }} onPress={() => id !== active && switchTo(id, draft)} className="flex-1 flex-row items-center gap-3 pl-4 pr-1 py-2.5 min-h-16 active:opacity-70">
                  <Dot on={id === active} />
                  <View className="flex-1">
                    <Text className="font-medium text-base leading-[22px]">{nameOf(id)}</Text>
                    <Text className="text-sm text-muted">{(nameOf(id) === t.number(id) ? (i ? t.viaCan : t.viaBluetooth) : `${t.number(id)}, ${low(i ? t.viaCan : t.viaBluetooth)}`)}</Text>
                  </View>
                </Pressable>
                <IconButton clear icon="edit" name={`${t.rename}: ${nameOf(id)}`} onPress={() => show({ kind: 'name', id })} />
              </View>
            ))}
          </Card>
        </Section>
      )}

      <About />
      <Danger onPress={() => void leave()}>{t.disconnect}</Danger>
    </View>
  );
}

/** Почему настройки закрыты и что с этим делать. */
export function ReadOnly() {
  const read = useSession((s) => s.reads[s.active]);
  if (!read || read.kind === 'ok') return null;
  const text = read.version === FD ? t.lockedFar : { unknown: t.lockedUnknown, bad: t.lockedBad, silent: t.lockedSilent }[read.kind](read.version);
  return (
    <Surface className="rounded-3xl p-4 gap-3.5">
      <View className="flex-row gap-3">
        <Icon name="alert-triangle" color={C.warn} />
        <View className="flex-1">
          <Text className="font-semibold text-lg leading-6">{t.viewOnly}</Text>
          <Text className="text-base leading-[23px] mt-1.5" style={{ color: C.soft }}>{text}</Text>
        </View>
      </View>
      <Main icon="share" onPress={() => void sendLog()}>{t.sendLog}</Main>
      {read.kind !== 'unknown' && read.version !== FD && <Spare onPress={() => void readAgain()}>{t.readAgain}</Spare>}
      <Text className="text-sm text-muted">{read.kind === 'unknown' ? t.logHelps : t.logHelpsWhy} {t.logHas(serialInLog())}</Text>
    </Surface>
  );
}

function About() {
  const version = useSession((s) => s.version);
  const read = useSession((s) => s.reads[s.active]);
  const device = useSession((s) => s.device);
  const about = useSession((s) => s.about);
  const far = useSession((s) => s.kind === 'fardriver');
  const first = useSession((s) => s.ids[0] === s.active);
  const settings = !read ? t.reading : read.kind !== 'ok' ? t.viewOnly : read.outside.length ? t.settingsOutside(read.outside.length) : t.settingsRead(Object.keys(read.values).length);
  return (
    <Section name={t.about}>
      <Rows
        rows={[
          // Модель отвечает только тот, к которому подключён Bluetooth
          ...(first ? [{ key: 'm', note: t.model, head: far && version?.model !== 'FarDriver' ? `FarDriver ${version?.model}` : far ? 'FarDriver' : `Flipsky ${version?.model ?? ''}`, flip: true }] : []),
          { key: 'f', note: t.firmware, head: (far ? version?.firmware : read?.version ?? version?.firmware) || '–', flip: true },
          ...(about?.savedAt ? [{ key: 'd', note: t.savedOn, head: when(+about.savedAt), flip: true }] : []),
          { key: 'p', note: t.settings, head: settings, flip: true },
          { key: 'b', note: t.sensor, head: device?.name ?? '', flip: true },
        ]}
      >
        {!!about?.serial && (
          <Pressable accessibilityRole="button" onPress={() => (phone.copy(about.serial!), say(t.copied))} className="px-4 py-3 border-t border-separator active:opacity-70">
            <View className="flex-row justify-between">
              <Text className="text-sm text-muted">{t.serial}</Text>
              <Text className="font-medium text-sm" style={{ color: C.soft }}>{t.copyIt}</Text>
            </View>
            <Text className="font-medium text-base leading-[22px]">{about.serial}</Text>
          </Pressable>
        )}
      </Rows>
    </Section>
  );
}
