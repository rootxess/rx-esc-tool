import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Path, Text as SvgText } from 'react-native-svg';
import { num, t } from '../i18n';
import { session } from '../session';
import { C } from './colors';

const TICKS = 90;
const TICK_Y = { minor: [13, 31], major: [8, 31], needle: [0, 36], text: 52 } as const;
const MOVE_MS = 120;
export const SCALE_H = 58;

/** Круглый конец шкалы мощности: не больше шести крупных делений. */
export function roof(w: number) {
  const step = [0.5, 1, 2, 5, 10, 20].find((s) => w / 1000 / s <= 6) ?? 50;
  const n = Math.max(1, Math.ceil(w / 1000 / step));
  return { n, top: n * step * 1000, label: (k: number) => num(k * step, step < 1 && k % 2 ? 1 : 0) + (k === n ? ` ${t.kw}` : '') };
}
export const DUTY = { n: 5, top: 100, label: (k: number) => k * 20 + (k === 5 ? ' %' : '') };

type Props = {
  width: number;
  /** Крупных делений и подпись каждого. */
  n: number;
  label: (k: number) => string;
  share: number;
  color: string;
  /** Связь пропала: числа старые. */
  old: boolean;
  /** Наибольшее за поездку. */
  peak?: number;
};
/** Полоса из делений с бегунком: мощность и Duty. */
export function Scale({ width, n, label, share, color, old, peak }: Props) {
  const calm = useReducedMotion();
  const left = 12;
  const span = width - 24;
  const part = Math.round(TICKS / n);
  const all = n * part;
  const x = (i: number) => left + (i / all) * span;
  const draw = (keep: (i: number) => boolean) =>
    Array.from({ length: all + 1 }, (_, i) => i).filter(keep).map((i) => {
      const [a, b] = i % part ? TICK_Y.minor : TICK_Y.major;
      return `M${x(i).toFixed(1)} ${a}V${b}`;
    }).join('');
  const at = useSharedValue(0);
  const to = Math.min(1, Math.max(0, share));
  useEffect(() => {
    at.value = calm ? to : withTiming(to, { duration: MOVE_MS });
  }, [to, calm, at]);
  const lit = useAnimatedStyle(() => ({ width: left + at.value * span }), [span]);
  const needle = useAnimatedStyle(() => ({ transform: [{ translateX: left + at.value * span - 1.75 }] }), [span]);
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ width, height: SCALE_H }}>
      <Svg width={width} height={SCALE_H} style={{ position: 'absolute' }}>
        <Path d={draw((i) => i % part > 0)} stroke={C.tick} strokeWidth={2} />
        <Path d={draw((i) => i % part === 0)} stroke={C.edge} strokeWidth={2} />
        {Array.from({ length: n + 1 }, (_, k) => (
          <SvgText key={k} x={x(k * part)} y={TICK_Y.text} fontSize={13} fontFamily="GoogleSans_400Regular" fill={C.muted} textAnchor={k === n ? 'end' : k ? 'middle' : 'start'} dx={k === n ? 12 : k ? 0 : -4}>
            {label(k)}
          </SvgText>
        ))}
      </Svg>
      {!old && (
        <Animated.View style={[{ position: 'absolute', height: 40, overflow: 'hidden' }, lit]}>
          <Svg width={width} height={40}><Path d={draw(() => true)} stroke={color} strokeWidth={2.5} /></Svg>
          <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, experimental_backgroundImage: `linear-gradient(to right, ${C.bg}b8, ${C.bg}00)` }} />
        </Animated.View>
      )}
      {!!peak && !old && <View style={{ position: 'absolute', left: left + Math.min(1, peak) * span - 1.25, top: 3, height: 28, width: 2.5, backgroundColor: C.fg }} />}
      <Animated.View style={[{ position: 'absolute', top: TICK_Y.needle[0], height: TICK_Y.needle[1], width: 3.5, borderRadius: 2, backgroundColor: old ? C.dim : C.accent }, needle]} />
    </View>
  );
}

/** Что делает мотор, одним словом. Рекуперация выделена цветом. */
/** Flipsky шлёт электрические обороты, FarDriver обороты мотора. */
export const turns = (x: number) => `${num(x)} ${session().kind === 'fardriver' ? t.rpm : 'ERPM'}`;
export function moving(watts: number, erpm: number) {
  const regen = watts < -20;
  return { regen, word: regen ? t.regen : watts > 20 ? t.accel : erpm ? t.coast : t.stopped };
}
