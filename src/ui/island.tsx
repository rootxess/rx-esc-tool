import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C } from './colors';
import { Icon, Text, type IconName } from './kit';

/** Пружины из Bottom bar, designbookmark.com/motion/bottom-bar. */
const LABEL = { stiffness: 300, damping: 26, mass: 1 };
const LIGHT = { stiffness: 340, damping: 28, mass: 1 };
const POP = { stiffness: 520, damping: 14, mass: 1 };
const GAP = 4;
const PAD = 8;
const ICON_TAB = 50;
export const ISLAND = 64;
export type IslandOptions = { title: string; icon: IconName; badge?: number; badgeName?: string };

export function Island({ state, descriptors, emitter, navigateToTab }: BottomTabBarProps) {
  const { bottom } = useSafeAreaInsets();
  const [names, setNames] = useState<number[]>([]);
  const calm = useReducedMotion();
  const x = useSharedValue(PAD);
  const w = useSharedValue(ICON_TAB);
  const full = names[state.index] ?? 0;

  useEffect(() => {
    if (!full) return;
    const go = (v: number) => (calm ? v : withSpring(v, LIGHT));
    x.value = go(PAD + state.index * (ICON_TAB + GAP));
    w.value = go(ICON_TAB + full + PAD);
  }, [state.index, full, calm, x, w]);

  const light = useAnimatedStyle(() => ({ width: w.value, transform: [{ translateX: x.value }] }));
  return (
    <View pointerEvents="box-none" className="absolute left-0 right-0 bottom-0 items-center" style={{ paddingTop: 28, paddingBottom: bottom + 12, experimental_backgroundImage: `linear-gradient(to top, ${C.bg} 55%, ${C.bg}00)` }}>
      <View accessibilityRole="tablist" className="flex-row bg-default rounded-[32px]" style={{ gap: GAP, padding: PAD, boxShadow: '0 8px 24px rgba(0,0,0,0.5)' }}>
        <Animated.View className="absolute h-12 rounded-3xl bg-segment" style={[{ left: 0, top: PAD }, light]} />
        {state.routes.map((r, i) => {
          const options = descriptors[r.key].options as IslandOptions;
          const on = i === state.index;
          return (
            <Tab
              key={r.key}
              on={on}
              calm={calm}
              icon={options.icon}
              name={options.title}
              badge={options.badge}
              badgeName={options.badgeName}
              width={names[i] ?? 0}
              measured={(n) => setNames((all) => (all[i] === n ? all : Object.assign([...all], { [i]: n })))}
              onPress={() => {
                const e = emitter.emit({ type: 'tabPress', target: r.key, canPreventDefault: true });
                if (!on && !e.defaultPrevented) navigateToTab(r.key);
              }}
            />
          );
        })}
      </View>
    </View>
  );
}

type TabProps = { on: boolean; calm: boolean; icon: IconName; name: string; badge?: number; badgeName?: string; width: number; measured: (n: number) => void; onPress: () => void };

function Tab({ on, calm, icon, name, badge, badgeName, width, measured, onPress }: TabProps) {
  const open = useSharedValue(on ? 1 : 0);
  const pop = useSharedValue(1);
  useEffect(() => {
    open.value = calm ? Number(on) : withSpring(Number(on), LABEL);
    if (on && !calm) pop.value = withSequence(withTiming(0.72, { duration: 0 }), withSpring(1, { ...POP, velocity: 6 }));
  }, [on, calm, open, pop]);
  const label = useAnimatedStyle(() => ({ width: Math.max(0, open.value) * (width + PAD), opacity: Math.min(1, Math.max(0, open.value * 1.4 - 0.4)) }));
  const picture = useAnimatedStyle(() => ({ transform: [{ scale: pop.value }] }));
  return (
    <Pressable accessibilityRole="tab" accessibilityLabel={badge ? `${name}, ${badgeName}` : name} accessibilityState={{ selected: on }} onPress={onPress} className="flex-row items-center h-12 px-[13px] active:opacity-70">
      <Animated.View style={picture}>
        <Icon name={icon} color={on ? C.fg : C.muted} />
        {!!badge && (
          <View className="absolute min-w-[18px] h-[18px] rounded-full items-center justify-center px-1" style={{ right: -9, top: -7, backgroundColor: C.fresh }}>
            <Text maxFontSizeMultiplier={1} className="font-semibold text-[11px] leading-[14px]" style={{ color: C.bg }}>{badge}</Text>
          </View>
        )}
      </Animated.View>
      <Animated.View style={[{ height: 20, overflow: 'hidden' }, label]}>
        <View style={{ position: 'absolute', left: PAD, top: 0, width: 200, flexDirection: 'row' }}>
          <Text maxFontSizeMultiplier={1.2} numberOfLines={1} className="font-medium text-sm leading-5" onLayout={(e) => measured(Math.ceil(e.nativeEvent.layout.width))}>{name}</Text>
        </View>
      </Animated.View>
    </Pressable>
  );
}
