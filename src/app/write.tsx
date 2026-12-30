import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { when } from '../copies';
import { t } from '../i18n';
import { useLook } from '../prefs';
import { FD, useSession } from '../session';
import { rulesFor } from '../tune';
import { closeJob, keep, putBack, useJob, useProgress, verify, type Job, type Stage } from '../tune/job';
import { C } from '../ui/colors';
import { LogHas, sendLog } from '../ui/home';
import { Icon, Text, type IconName } from '../ui/kit';
import { Main, say, Spare, SubScreen } from '../ui/parts';
import { show, useRepeat, useTargets } from '../ui/sheets';
import { nameOf } from '../tune';

const RUN: Stage[] = ['read', 'send', 'check'];
const HEAD = (): Record<Stage, string> => ({
  read: t.writing, send: t.writing, check: t.writing, done: t.written, temp: t.writtenTemp, part: t.writtenPart, none: t.writtenNone, reverted: t.notKept,
  unknown: t.unconfirmed, moved: t.notStarted, spin: t.notStarted, failed: t.notStarted,
});

export default function Write() {
  useLook();
  const job = useJob();
  const router = useRouter();
  // Экран уходит вместе с записью: на неизвестный исход ведёт баннер
  useEffect(() => () => void closeJob(), []);
  useEffect(() => {
    if (!job) router.dismissTo('/settings');
  }, [!job]);
  return job ? <Shown job={job} /> : null;
}

function Shown({ job }: { job: Job }) {
  const router = useRouter();
  const seen = useProgress();
  const device = useSession((s) => s.key);
  const phase = useSession((s) => s.phase);
  const targets = useTargets();
  const repeat = useRepeat();
  const { stage } = job;
  const r = rulesFor(job.version);
  const all = Object.keys(job.sent).length;
  const at = RUN.indexOf(stage);
  const running = at >= 0;
  const names = (keys: string[]) => keys.map((k) => (r.has(k) ? r.full(r.at(k)) : k)).join(', ');
  const far = job.version === FD;
  // FarDriver считаем частями потока, FTESC настройками
  const size = useSession((s) => s.readAll);
  const over = ['done', 'temp', 'part', 'none', 'reverted'].includes(stage);
  const steps: { name: string; note: string; state: 'ok' | 'live' | 'wait' | 'bad' }[] = [
    { name: t.stepRead, note: '', state: ['moved', 'spin', 'failed'].includes(stage) ? 'bad' : at === 0 ? 'live' : 'ok' },
    { name: t.stepSend, note: t.nChanges(all), state: at === 1 ? 'live' : at > 1 || over || stage === 'unknown' ? 'ok' : 'wait' },
    {
      name: t.stepCheck,
      note: stage === 'unknown' ? t.noConfirm : over ? t.matched(all - job.missed.length, all) : at === 2 && seen ? t.readOf(seen, far ? size : r.params.length) : '',
      state: stage === 'done' || stage === 'temp' ? 'ok' : over || stage === 'unknown' ? 'bad' : at === 2 ? 'live' : 'wait',
    },
    ...(far ? [{ name: t.stepStore, note: '', state: stage === 'done' ? ('ok' as const) : stage === 'temp' ? ('bad' as const) : ('wait' as const) }] : []),
  ];
  const away = device !== job.device.key;
  const text: Record<Stage, string> = {
    read: t.keepNear, send: t.keepNear, check: t.keepNear,
    done: far ? t.farDone : t.doneText, temp: t.farTemp, part: `${t.partText} ${names(job.missed)}.${far ? ` ${t.farBack}` : ''}`, none: far ? t.farNone : t.noneText, reverted: `${t.revertedText} ${names(job.missed)}.`,
    unknown: t.unknownText + (away ? ` ${t.unknownOther(job.name)}` : ''), moved: t.movedText, spin: t.spinText, failed: t.failedText,
  };
  const checking = stage === 'unknown' && !away && ['connecting', 'reading'].includes(phase);
  const settings = () => (closeJob(), router.dismissTo('/settings'));
  const [saving, setSaving] = useState(false);
  const store = async () => {
    setSaving(true);
    const bad = await keep();
    setSaving(false);
    if (bad) say(bad === 'spin' ? t.storeSpin : t.storeFailed);
  };
  const back = () => {
    putBack();
    router.replace('/compare');
  };
  return (
    <SubScreen
      title={HEAD()[stage]}
      sub={`${job.name}, ${when(job.at).toLowerCase()}`}
      held={running ? t.waitWrite : undefined}
      foot={
        running ? undefined : (
          <>
            {stage === 'unknown' && <Main off={checking} onPress={verify}>{t.connectAndCheck}</Main>}
            {stage === 'temp' && <Main off={saving || away || phase !== 'ready'} onPress={() => void store()}>{t.store}</Main>}
            {stage === 'done' && targets.length > 0 && (
              <Main onPress={() => (targets.length === 1 ? void repeat(targets[0].id) : show({ kind: 'repeat' }))}>{targets.length === 1 ? t.repeatOn(nameOf(targets[0].id)) : t.repeatOther}</Main>
            )}
            {['moved', 'spin', 'failed', 'reverted', 'part', 'none'].includes(stage) && <Main onPress={() => router.replace('/compare')}>{t.compare}</Main>}
            {stage !== 'unknown' && <Spare onPress={settings}>{t.toTuning}</Spare>}
            {['done', 'temp', 'part'].includes(stage) && <Spare icon="undo" onPress={back}>{t.putBack}</Spare>}
            {['unknown', 'part', 'none', 'reverted'].includes(stage) && <><Spare icon="share" onPress={() => void sendLog()}>{t.sendLog}</Spare><LogHas /></>}
          </>
        )
      }
    >
      <View accessibilityLiveRegion="polite" className="rounded-3xl bg-surface overflow-hidden">
        {steps.map((s, i) => <Step key={s.name} first={!i} {...s} />)}
      </View>
      <Text className="text-base leading-[23px] px-1" style={{ color: C.soft }}>{text[stage]}</Text>
      {over && job.extra.length > 0 && <Text className="text-base leading-[23px] px-1" style={{ color: C.warn }}>{`${t.extraText} ${names(job.extra)}.`}</Text>}
    </SubScreen>
  );
}

const LOOK: Record<'ok' | 'live' | 'wait' | 'bad', [IconName, string]> = { ok: ['check-circle', 'ok'], live: ['sync', 'accent'], wait: ['clock', 'edge'], bad: ['close-circle', 'stop'] };
function Step({ name, note, state, first }: { name: string; note: string; state: keyof typeof LOOK; first: boolean }) {
  const calm = useReducedMotion();
  const a = useSharedValue(0);
  useEffect(() => {
    if (state === 'live' && !calm) a.value = withRepeat(withTiming(360, { duration: 1100, easing: Easing.linear }), -1);
    else {
      cancelAnimation(a);
      a.value = 0;
    }
  }, [state, calm, a]);
  const spin = useAnimatedStyle(() => ({ transform: [{ rotate: `${a.value}deg` }] }));
  const [icon, color] = LOOK[state];
  return (
    <View accessible className={`flex-row items-center gap-3 p-4 ${first ? '' : 'border-t border-separator'}`}>
      <Animated.View style={spin}><Icon name={icon} size={22} color={C[color as keyof typeof C]} /></Animated.View>
      <View className="flex-1">
        <Text className="font-medium text-base leading-[22px]" style={{ color: state === 'wait' ? C.muted : C.fg }}>{name}</Text>
        {!!note && <Text className="text-sm text-muted">{note}</Text>}
      </View>
    </View>
  );
}
