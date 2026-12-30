import { useRouter } from 'expo-router';
import { Button } from 'heroui-native/button';
import { ListGroup } from 'heroui-native/list-group';
import { Fragment, useEffect, type ReactNode } from 'react';
import { useCopies } from '../copies';
import { Linking, View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { needsLocation } from '../ble';
import { t } from '../i18n';
import { allow, connect, leave, retry, scan, toList, turnOn, useSession } from '../session';
import { useNow } from './clock';
import { C } from './colors';
import { Icon, Rows, Text, type IconName } from './kit';
import { LogHas, sendLog } from './home';
import { Main as Big, Spare as Small } from './parts';
import { Plug } from './plug';

const WEAK_DBM = -85;
const TURN = 2 * Math.PI * 26;

function Ring({ icon, busy }: { icon: IconName; busy?: boolean }) {
  const calm = useReducedMotion();
  const a = useSharedValue(0);
  useEffect(() => {
    if (busy && !calm) a.value = withRepeat(withTiming(360, { duration: 1200, easing: Easing.linear }), -1);
    return () => cancelAnimation(a);
  }, [busy, calm, a]);
  const spin = useAnimatedStyle(() => ({ transform: [{ rotate: `${a.value}deg` }] }));
  return (
    <View className="w-14 h-14 items-center justify-center">
      <Animated.View style={[{ position: 'absolute' }, spin]}>
        <Svg width={56} height={56} fill="none" strokeWidth={3}>
          <Circle cx={28} cy={28} r={26} stroke={C.ring} />
          {busy && <Circle cx={28} cy={28} r={26} stroke={C.fg} strokeLinecap="round" strokeDasharray={[TURN * 0.3, TURN]} />}
        </Svg>
      </Animated.View>
      <Icon name={icon} />
    </View>
  );
}

function Status({ icon, busy, head, sub, right }: { icon: IconName; busy?: boolean; head: string; sub: string; right?: ReactNode }) {
  return (
    <View accessibilityLiveRegion="polite" className="flex-row items-center gap-3.5 min-h-16 mb-4">
      <Ring icon={icon} busy={busy} />
      <View className="flex-1">
        <Text className="font-semibold text-xl leading-6">{head}</Text>
        <Text className="text-sm text-muted">{sub}</Text>
      </View>
      {right}
    </View>
  );
}

const Main = (p: Parameters<typeof Big>[0]) => <View className="mt-3"><Big {...p} /></View>;
const Spare = (p: Parameters<typeof Big>[0]) => <View className="mt-3"><Small {...p} /></View>;

export function Search() {
  const gate = useSession((s) => s.gate);
  const phase = useSession((s) => s.phase);
  if (gate === 'wait') return null;
  if (gate === 'ask')
    return (
      <>
        <Status icon="bluetooth-search" head={t.needAccess} sub={t.needAccessNote} />
        <Rows rows={[needsLocation ? { key: 'l', head: t.location, note: t.locationNote } : { key: 'n', head: t.nearby, note: t.nearbyNote }]} />
        <Main onPress={allow}>{t.allow}</Main>
      </>
    );
  if (gate === 'never')
    return (
      <>
        <Status icon="alert-circle" head={t.denied} sub={t.deniedNote} />
        <Rows rows={[{ key: 'd', head: t.deniedTip, note: t.deniedTipNote }]} />
        <Main onPress={() => void Linking.openSettings()}>{t.openSettings}</Main>
      </>
    );
  if (gate === 'off')
    return (
      <>
        <Status icon="bluetooth-off" head={t.off} sub={t.offNote} />
        <Main onPress={() => void turnOn()}>{t.turnOn}</Main>
      </>
    );
  if (gate === 'unsupported') return <Status icon="bluetooth-off" head={t.unsupported} sub={t.unsupportedNote} />;
  if (phase === 'connecting' || phase === 'reading') return <Joining reading={phase === 'reading'} />;
  if (phase === 'failed' || phase === 'alien') return <Problem alien={phase === 'alien'} />;
  return <Around busy={phase === 'scan'} />;
}

function Around({ busy }: { busy: boolean }) {
  const devices = useSession((s) => s.devices);
  const scanned = useSession((s) => s.scanned);
  const from = useSession((s) => s.scanFrom);
  const now = useNow(!busy);
  const wait = Math.max(0, Math.ceil((from - now) / 1000));
  const again = wait ? t.scanWait(wait) : t.scanAgain;
  const order = { flipsky: 0, fardriver: 1, unknown: 2 };
  const list = [...devices].sort((a, b) => order[a.kind] - order[b.kind]);
  const kind = { flipsky: t.isFlipsky, fardriver: t.isFarDriver, unknown: t.isUnknown };

  if (!busy && !scanned)
    return (
      <>
        <Status icon="bluetooth" head={t.start} sub={t.powerOn} />
        <Main onPress={() => void scan()} off={wait > 0}>{wait ? again : t.scan}</Main>
      </>
    );
  if (!busy && !list.length)
    return (
      <>
        <Status icon="alert-circle" head={t.notFound} sub={t.bluetoothOn} />
        <Rows rows={[{ key: 'p', head: t.powerOn, note: t.powerOnNote }, moduleTip(), { key: 'c', head: t.closeOthers, note: t.closeOthersNote }]} />
        <Main onPress={() => void scan()} off={wait > 0}>{again}</Main>
        <OpenCopy />
      </>
    );
  return (
    <>
      <Status
        icon={busy ? 'bluetooth-search' : 'bluetooth'}
        busy={busy}
        head={busy ? t.scanning : t.found(list.length)}
        sub={busy ? t.overBluetooth : t.chooseYours}
        right={!busy && <Button variant="tertiary" size="sm" className="h-12 rounded-full" isDisabled={wait > 0} onPress={() => void scan()}>{again}</Button>}
      />
      {list.length > 0 && (
        <ListGroup className="rounded-3xl p-0 overflow-hidden">
          {list.map((d, i) => (
            <Fragment key={d.id}>
              {i > 0 && <View className="h-px bg-separator" />}
              <ListGroup.Item className="min-h-[76px] px-4 active:opacity-70" accessibilityRole="button" onPress={() => void connect(d)}>
                <ListGroup.ItemPrefix><Icon name={d.rssi < WEAK_DBM ? 'signal-low' : 'signal-full'} /></ListGroup.ItemPrefix>
                <ListGroup.ItemContent>
                  <ListGroup.ItemTitle>{d.name}</ListGroup.ItemTitle>
                  <ListGroup.ItemDescription>{kind[d.kind] + (d.rssi < WEAK_DBM ? `, ${t.weak}` : '')}</ListGroup.ItemDescription>
                </ListGroup.ItemContent>
                <ListGroup.ItemSuffix />
              </ListGroup.Item>
            </Fragment>
          ))}
        </ListGroup>
      )}
    </>
  );
}

function Joining({ reading }: { reading: boolean }) {
  const name = useSession((s) => s.device?.name ?? '');
  const n = useSession((s) => s.readCount);
  const all = useSession((s) => s.readAll);
  const far = useSession((s) => s.kind === 'fardriver');
  return (
    <>
      <View accessibilityLiveRegion="polite" className="items-center pt-5 pb-2.5">
        <Plug mode="wait" joined={reading} />
        <Text className="font-semibold text-2xl leading-[29px] tracking-[-0.5px] mt-3.5">{reading ? (far ? t.collecting : t.reading) : t.connecting}</Text>
        <Text className="text-[15px] leading-[22px] text-muted mt-1">{reading && all ? (far ? t.partsOf(n, all) : t.readOf(n, all)) : name}</Text>
      </View>
      <Bar part={reading && all ? n / all : null} />
      <Spare onPress={() => void leave()}>{t.cancel}</Spare>
    </>
  );
}

/** Полоса чтения. Пока доля неизвестна, бегунок ходит туда и обратно. */
function Bar({ part }: { part: number | null }) {
  const calm = useReducedMotion();
  const x = useSharedValue(0);
  const unknown = part === null;
  useEffect(() => {
    if (unknown && !calm) x.value = withRepeat(withTiming(178, { duration: 900, easing: Easing.inOut(Easing.ease) }), -1, true);
    else x.value = 0;
    return () => cancelAnimation(x);
  }, [unknown, calm, x]);
  const run = useAnimatedStyle(() => ({ transform: [{ translateX: `${x.value}%` }] }));
  return (
    <View className="h-2 mt-3 rounded-full bg-default overflow-hidden">
      <Animated.View className="h-2 rounded-full bg-foreground" style={[{ width: `${unknown ? 36 : part * 100}%` }, run]} />
    </View>
  );
}

const moduleTip = () => ({ key: 'm', head: t.module, note: t.moduleNote });

function Problem({ alien }: { alien: boolean }) {
  // Модуль ответил, а контроллер за ним нет: похоже на разъём
  const flipsky = useSession((s) => s.device?.kind === 'flipsky');
  return (
    <>
      <Status icon="alert-circle" head={alien ? t.alien : t.failed} sub={alien ? t.alienNote : ''} />
      <Rows rows={[...(alien && flipsky ? [moduleTip()] : []), alien ? { key: 'a', head: t.alienTip, note: t.alienTipNote } : { key: 'f', head: t.failedTip, note: t.failedTipNote }]} />
      <Main onPress={alien ? toList : () => void retry()}>{alien ? t.toList : t.retry}</Main>
      {!alien && <Spare onPress={toList}>{t.toList}</Spare>}
      <Spare icon="share" onPress={() => void sendLog()}>{t.sendLog}</Spare>
      <LogHas />
    </>
  );
}

/** Старые настройки можно посмотреть и без связи. */
function OpenCopy() {
  const router = useRouter();
  if (!useCopies().length) return null;
  return <Spare onPress={() => router.navigate('/copies')}>{t.openCopy}</Spare>;
}
