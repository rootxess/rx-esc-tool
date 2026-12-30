import { useNavigation, useRouter } from 'expo-router';
import { Button } from 'heroui-native/button';
import { Surface } from 'heroui-native/surface';
import { Switch } from 'heroui-native/switch';
import { Tabs } from 'heroui-native/tabs';
import { useEffect, type ReactNode } from 'react';
import { BackHandler, Pressable, ScrollView, View } from 'react-native';
import Animated, { FadeInDown, FadeOutDown, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '../i18n';
import { store } from '../phone';
import type { Warning } from '../tune/rules';
import { C } from './colors';
import { Icon, Label, Text, type IconName } from './kit';

export const IconButton = ({ icon, name, onPress, clear, dot, size = 20 }: { icon: IconName; name: string; onPress: () => void; clear?: boolean; dot?: boolean; size?: number }) => (
  <Pressable accessibilityRole="button" accessibilityLabel={name} hitSlop={4} onPress={onPress} className={`w-11 h-11 rounded-full items-center justify-center active:opacity-70 ${clear ? '' : 'bg-default'}`}>
    <Icon name={icon} size={size} />
    {dot && <View className="absolute right-0.5 top-0.5 w-2.5 h-2.5 rounded-full bg-accent border-2 border-background" style={{ width: 13, height: 13 }} />}
  </Pressable>
);

type Act = { children: string; onPress: () => void; off?: boolean; icon?: IconName };
const act = (variant: 'primary' | 'tertiary' | 'danger-soft') => ({ children, onPress, off, icon }: Act) => (
  <Button size="lg" variant={variant} className={`rounded-full ${variant === 'primary' ? 'h-14' : 'h-12'}`} isDisabled={off} onPress={onPress}>
    {icon && <Icon name={icon} size={20} color={variant === 'primary' ? C.onAccent : C.fg} />}
    <Button.Label className="shrink text-center">{children}</Button.Label>
  </Button>
);
export const Main = act('primary');
export const Spare = act('tertiary');
export const Danger = act('danger-soft');

/** Экран поверх вкладок: стрелка назад, заголовок, прижатый низ. held не даёт уйти и объясняет почему. */
export function SubScreen({ title, sub, foot, held, children }: { title: string; sub?: string; foot?: ReactNode; held?: string; children: ReactNode }) {
  const { top, bottom } = useSafeAreaInsets();
  const router = useRouter();
  const nav = useNavigation();
  useEffect(() => {
    nav.setOptions({ gestureEnabled: !held });
    if (!held) return;
    const s = BackHandler.addEventListener('hardwareBackPress', () => (say(held), true));
    return () => s.remove();
  }, [held, nav]);
  const back = () => (held ? say(held) : router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <View className="flex-1">
      <View className="flex-row items-center gap-3 px-5 pb-2.5" style={{ paddingTop: top + 12 }}>
        <IconButton icon="chevron-left" size={24} name={t.back} onPress={back} />
        <View className="flex-1">
          <Text accessibilityRole="header" className="font-semibold text-xl leading-6">{title}</Text>
          {!!sub && <Text className="text-sm text-muted">{sub}</Text>}
        </View>
      </View>
      <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: foot ? 16 : bottom + 24, gap: 18, flexGrow: 1 }}>
        {children}
      </ScrollView>
      {foot && <View className="px-5 pt-2.5 gap-2.5 border-t border-separator" style={{ paddingBottom: bottom + 14 }}>{foot}</View>}
    </View>
  );
}

export const Section = ({ name, children }: { name: string; children: ReactNode }) => (
  <View>
    <Label>{name}</Label>
    {children}
  </View>
);
export const Card = ({ children }: { children: ReactNode }) => <Surface className="p-0 rounded-3xl overflow-hidden">{children}</Surface>;
export const NotCarried = ({ own, absent }: { own: string[]; absent: string[] }) => (
  <>
    {absent.length > 0 && <Hint>{t.notInFirmware(absent.join(', '))}</Hint>}
    {own.length > 0 && <Hint>{t.notOurs(own.join(', '))}</Hint>}
  </>
);
export const Hint = ({ children }: { children: ReactNode }) => <Text className="text-sm text-muted px-1">{children}</Text>;

type RowProps = {
  name: string;
  note?: string;
  noteColor?: string;
  value?: string;
  valueColor?: string;
  /** Значок справа. По умолчанию стрелка. */
  icon?: IconName | null;
  first?: boolean;
  badge?: number;
  onPress: () => void;
};
export const Row = ({ name, note, noteColor, value, valueColor, icon = 'chevron-right', first, badge, onPress }: RowProps) => (
  <Pressable accessibilityRole="button" onPress={onPress} className={`flex-row items-center gap-3 px-4 py-3 min-h-16 active:opacity-70 ${first ? '' : 'border-t border-separator'}`}>
    <View className="flex-1">
      <Text className="font-medium text-base leading-[22px]">{name}</Text>
      {!!note && <Text className="text-sm text-muted" style={noteColor ? { color: noteColor } : undefined}>{note}</Text>}
    </View>
    {!!value && <Text className="font-medium text-[17px] leading-[22px] max-w-[45%] text-right" style={{ color: valueColor ?? C.fg, fontVariant: ['tabular-nums'] }}>{value}</Text>}
    {!!badge && (
      <View accessible accessibilityLabel={t.nChanges(badge)} className="rounded-full min-w-7 h-7 px-2 items-center justify-center" style={{ backgroundColor: C.freshBg }}>
        <Text className="font-medium text-[13px] leading-4" style={{ color: C.fresh }}>{badge}</Text>
      </View>
    )}
    {icon && <Icon name={icon} size={20} color={C.muted} />}
  </Pressable>
);

export const Dot = ({ on }: { on: boolean }) => (
  <View className={`w-[22px] h-[22px] rounded-full items-center justify-center ${on ? 'bg-accent' : 'border-2 border-muted'}`}>
    {on && <View className="w-2 h-2 rounded-full bg-background" />}
  </View>
);
export const Choice = ({ name, note, tag, on, first, onPress, right }: { name: string; note?: string; tag?: string; on: boolean; first?: boolean; onPress: () => void; right?: ReactNode }) => (
  <View className={`flex-row items-center ${first ? '' : 'border-t border-separator'}`}>
    <Pressable accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={onPress} className="flex-1 flex-row items-center gap-3 px-4 py-2.5 min-h-14 active:opacity-70">
      <Dot on={on} />
      <View className="flex-1">
        <Text className={`text-base leading-[22px] ${on || note ? 'font-medium' : ''}`}>{name}</Text>
        {!!note && <Text className="text-sm text-muted">{note}</Text>}
      </View>
      {!!tag && <Text className="text-sm text-muted">{tag}</Text>}
    </Pressable>
    {right}
  </View>
);

export const Flip = ({ name, note, on, first, onChange }: { name: string; note?: string; on: boolean; first?: boolean; onChange: (on: boolean) => void }) => (
  <Pressable accessibilityRole="switch" accessibilityLabel={name} accessibilityState={{ checked: on }} onPress={() => onChange(!on)} className={`flex-row items-center gap-3 px-4 py-2.5 min-h-16 active:opacity-70 ${first ? '' : 'border-t border-separator'}`}>
    <View className="flex-1">
      <Text className="font-medium text-base leading-[22px]">{name}</Text>
      {!!note && <Text className="text-sm text-muted">{note}</Text>}
    </View>
    <View pointerEvents="none" importantForAccessibility="no-hide-descendants">
      <Switch isSelected={on} onSelectedChange={() => {}} />
    </View>
  </Pressable>
);

/** Выбор из двух-трёх коротких вариантов. */
export function Segments<K extends string>({ label, value, options, onChange }: { label: string; value: K; options: [K, string][]; onChange: (k: K) => void }) {
  return (
    <Tabs value={value} onValueChange={(v) => onChange(v as K)} accessibilityLabel={label}>
      <Tabs.List className="w-full rounded-full bg-default p-1">
        <Tabs.Indicator className="rounded-full bg-segment" />
        {options.map(([k, name]) => (
          <Tabs.Trigger key={k} value={k} className="flex-1 h-12">
            <Tabs.Label className="font-medium text-[15px]" style={{ color: k === value ? C.fg : C.soft }}>{name}</Tabs.Label>
          </Tabs.Trigger>
        ))}
      </Tabs.List>
    </Tabs>
  );
}

const LEVEL = { stop: ['close-circle', C.stop], risk: ['alert-triangle', C.warn], note: ['info', C.soft] } as const;
export const Warnings = ({ list }: { list: Warning[] }) =>
  list.map((w) => (
    <View key={w.text} accessible accessibilityLiveRegion="polite" className="flex-row gap-2.5 py-1">
      <Icon name={LEVEL[w.level][0]} size={20} color={LEVEL[w.level][1]} />
      <Text className="flex-1 text-[15px] leading-5" style={{ color: C.soft }}>
        <Text className="font-semibold text-[15px]" style={{ color: LEVEL[w.level][1] }}>{t.levels[w.level]}. </Text>
        {w.text}
      </Text>
    </View>
  ));

// Короткое сообщение внизу экрана
const toast = store({ text: '', n: 0 });
let timer: ReturnType<typeof setTimeout> | undefined;
export function say(text: string) {
  clearTimeout(timer);
  toast.set({ text, n: toast.get().n + 1 });
  timer = setTimeout(() => toast.set({ text: '' }), 2600);
}
export function Toast() {
  const { text, n } = toast.use((s) => s);
  const { bottom } = useSafeAreaInsets();
  const calm = useReducedMotion();
  if (!text) return null;
  return (
    <Animated.View key={n} pointerEvents="none" accessibilityLiveRegion="polite" entering={calm ? undefined : FadeInDown.duration(180)} exiting={calm ? undefined : FadeOutDown.duration(140)} className="absolute left-5 right-5 rounded-[20px] bg-foreground px-[18px] py-3.5" style={{ bottom: bottom + 92 }}>
      <Text className="font-medium text-base text-background">{text}</Text>
    </Animated.View>
  );
}
