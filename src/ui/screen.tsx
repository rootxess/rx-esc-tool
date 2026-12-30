import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fault, num, t } from '../i18n';
import { hush, useSession } from '../session';
import { nameOf, useTune } from '../tune';
import { useJob, type Stage } from '../tune/job';
import { C } from './colors';
import { ISLAND } from './island';
import { Icon, Text, Title } from './kit';
import { Main } from './parts';
import { pickController } from './sheets';

/** Не больше отступа над заголовком, чтобы его не задеть. */
const FADE = 12;
/** bar: над островком видна плашка черновика. */
export function Screen({ title, right, bar, children }: { title: string; right?: ReactNode; bar?: boolean; children: ReactNode }) {
  const { top, bottom } = useSafeAreaInsets();
  const draft = useDraftCount();
  const barred = bar && draft > 0;
  return (
    <View className="flex-1">
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingTop: top + 12, paddingBottom: bottom + ISLAND + 32 + (barred ? 76 : 0), paddingHorizontal: 20, flexGrow: 1 }}>
        <View className="flex-row items-center justify-between min-h-12 mb-3 gap-3">
          <View className="shrink"><Title>{title}</Title></View>
          {right}
        </View>
        <Banners />
        {children}
      </ScrollView>
      {/* Прокрутка гаснет, не доходя до часов и значков телефона */}
      <View pointerEvents="none" className="absolute top-0 inset-x-0" style={{ height: top + FADE, experimental_backgroundImage: `linear-gradient(to bottom, ${C.bg} ${Math.round((top / (top + FADE)) * 100)}%, ${C.bg}00)` }} />
      {barred && <View pointerEvents="box-none" className="absolute left-5 right-5" style={{ bottom: bottom + ISLAND + 22 }}><DraftBar /></View>}
    </View>
  );
}

export const useDraftCount = () => Object.keys(useTune()?.draft ?? {}).length;
export function DraftBar() {
  const tune = useTune();
  const router = useRouter();
  const n = Object.keys(tune?.draft ?? {}).length;
  if (!tune || !n) return null;
  const bad = tune.r.stops(tune.context).length;
  return (
    <View className="flex-row items-center justify-between gap-3 rounded-[32px] p-2 pl-5" style={{ backgroundColor: C.bar }}>
      <Text accessibilityLiveRegion="polite" className="font-medium text-base shrink" style={bad ? { color: C.stop } : undefined}>{bad ? t.toFix(bad) : t.notWritten(n)}</Text>
      <Main onPress={() => router.push('/compare')}>{t.compare}</Main>
    </View>
  );
}

function Banner({ head, text, act, onPress }: { head: string; text: string; act: string; onPress: () => void }) {
  return (
    <View accessibilityRole="alert" accessibilityLiveRegion="assertive" className="flex-row items-center gap-3 rounded-[20px] pl-4 pr-2 py-3 mb-3" style={{ backgroundColor: C.alarm }}>
      <Icon name="alert-circle" color={C.stop} />
      <View className="flex-1">
        <Text className="font-semibold text-base">{head}</Text>
        <Text className="text-sm" style={{ color: C.alarmText }}>{text}</Text>
      </View>
      <Pressable accessibilityRole="button" onPress={onPress} className="h-12 px-4 rounded-full justify-center active:opacity-70" style={{ backgroundColor: C.alarmButton }}>
        <Text className="font-medium text-[15px]">{act}</Text>
      </Pressable>
    </View>
  );
}
/** Ошибка контроллера и запись, которую надо довести до конца. Видны на каждом разделе. */
export function Banners() {
  const alarm = useSession((s) => s.alarm);
  const many = useSession((s) => s.ids.length > 1);
  const job = useJob();
  const router = useRouter();
  const heads: { [K in Stage]?: string } = { unknown: t.unconfirmed, temp: t.writtenTemp, reverted: t.notKept };
  return (
    <>
      {job && heads[job.stage] && <Banner head={heads[job.stage]!} text={job.name} act={t.open} onPress={() => router.push('/write')} />}
      {alarm && <Banner head={(many ? `${nameOf(alarm.id)}: ` : '') + fault(alarm.live.fault)[0]} text={fault(alarm.live.fault)[1]} act={t.gotIt} onPress={hush} />}
    </>
  );
}

/** С каким контроллером работает экран. Когда их несколько, нажатие переключает. */
export function Who({ old, age }: { old: boolean; age?: number }) {
  const ids = useSession((s) => s.ids);
  const active = useSession((s) => s.active);
  const live = useSession((s) => s.live);
  const lost = useSession((s) => s.phase === 'lost');
  const draft = useTune()?.draft ?? {};
  if (!ids.length) return null;
  const many = ids.length > 1;
  const note = lost ? t.offline : old && live ? t.ago(age ?? 0) : live ? `${num(live.volts, 1)} ${t.v}` : t.reading;
  const other = ids.find((x) => x !== active)!;
  return (
    <Pressable
      disabled={!many}
      accessibilityRole={many ? 'button' : undefined}
      accessibilityLabel={`${nameOf(active)}, ${note}${many ? `. ${ids.length === 2 ? t.switchTo(nameOf(other)) : t.chooseWho}` : ''}`}
      onPress={() => pickController(ids, active, draft)}
      className="flex-row items-center gap-2.5 bg-default rounded-full px-3.5 min-h-12 shrink active:opacity-70"
    >
      <View className="w-2 h-2 rounded-full" style={{ backgroundColor: old || lost ? C.warn : C.ok }} />
      <View className="shrink">
        <Text numberOfLines={1} className="font-medium text-[15px] leading-[18px]">{nameOf(active)}</Text>
        <Text className="text-[13px] leading-4 text-muted" style={{ fontVariant: ['tabular-nums'] }}>{note}</Text>
      </View>
      {many && <Icon name={ids.length === 2 ? 'transfer' : 'chevron-down'} size={20} />}
    </Pressable>
  );
}
