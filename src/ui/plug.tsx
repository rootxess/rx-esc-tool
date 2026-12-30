import { useEffect } from 'react';
import { useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedProps, useAnimatedStyle, useDerivedValue, useFrameCallback, useReducedMotion, useSharedValue } from 'react-native-reanimated';
import Svg, { G, Path, Rect } from 'react-native-svg';
import { C } from './colors';
import { Icon } from './kit';

/** Рисунок и пружины plug-connect, designbookmark.com/motion/plug-connect. */
const SPRING = { pull: [280, 22], force: [520, 16], slack: [190, 19], arm: [260, 24] } as const;
/** Насколько вставлена вилка, пока связи нет. */
const HALF = { wait: 0.5, lost: 0.28 };
/** Видимая часть рисунка: левый край и ширина. При обрыве разъём мельче, провода длиннее. */
const VIEW = { wait: [0, 120], lost: [-90, 300] } as const;
const TOP = 8;
const HIGH = 48;
/** Поле одной половины разъёма, начало координат в центре. */
const HALF_W = 32;
const HALF_H = 14;
const RAYS = [0, 32, -32, 148, 180, 212];
const BODY = { jack: 'M-2-12h-11q-11 0-11 11v2q0 11 11 11h11q2 0 2-2v-20q0-2-2-2', socket: 'M1-12h12q11 0 11 11v2q0 11-11 11H1q-2 0-2-2v-20q0-2 2-2' };

const ACable = Animated.createAnimatedComponent(Path);

type Body = { x: number; v: number; t: number };
type Motion = { pull: Body; force: Body; slack: Body; arm: Body; mode: 'wait' | 'lost'; joined: boolean; on: boolean; wind: number; age: number; burst: number };

function unit(n: number) {
  'worklet';
  return Math.max(0, Math.min(1, n));
}
function move(a: Body, [k, c]: readonly [number, number], dt: number): Body {
  'worklet';
  const v = a.v + (-k * (a.x - a.t) - c * a.v) * dt;
  return { x: a.x + v * dt, v, t: a.t };
}

/** Вилка тянется к розетке и защёлкивается, когда связь есть. */
export function Plug({ mode, joined = false }: { mode: 'wait' | 'lost'; joined?: boolean }) {
  const { width } = useWindowDimensions();
  const [from, wide] = VIEW[mode];
  const k = width / wide;
  const calm = useReducedMotion();
  const rest = (x: number): Body => ({ x, v: 0, t: x });
  const at = joined ? 1 : calm ? HALF[mode] : 0;
  const m = useSharedValue<Motion>({
    pull: rest(at), force: rest(0), slack: rest(0), arm: rest(at), mode, joined, on: joined, wind: 0, age: 0, burst: 1,
  });

  useEffect(() => {
    const was = m.value;
    if (was.joined === joined) return;
    if (calm) m.value = { ...was, joined, on: joined, pull: rest(joined ? 1 : HALF[mode]), arm: rest(joined ? 1 : HALF[mode]) };
    else m.value = { ...was, joined, age: 0, wind: joined ? 0.135 : 0, pull: { ...was.pull, t: joined ? 0.3 : HALF[mode] }, on: joined && was.on };
  }, [joined, calm, mode, m]);

  useFrameCallback(({ timeSincePreviousFrame }) => {
    if (calm) return;
    const s = { ...m.value };
    const still = [s.pull, s.force, s.slack, s.arm].every((a) => Math.abs(a.x - a.t) < 0.002 && Math.abs(a.v) < 0.01);
    if (s.joined && s.on && still && s.burst > 0.45) return;
    const dt = Math.min(timeSincePreviousFrame ?? 0, 1000 / 30) / 1000;
    s.age += dt;
    s.burst += dt;
    if (!s.joined) s.pull = { ...s.pull, t: HALF[s.mode] + (s.mode === 'wait' || s.age < 5 ? 0.09 * Math.sin(s.age * 3.4) : 0) };
    if (s.wind > 0) {
      s.wind -= dt;
      if (s.wind <= 0) s.pull = { ...s.pull, t: 1 };
    }
    if (s.joined && !s.on && s.pull.x > 0.956) {
      s.on = true;
      s.burst = 0;
      s.force = { ...s.force, v: 99 };
      s.slack = { ...s.slack, v: -84 };
    }
    for (let i = 0; i < 4; i++) {
      s.arm = { ...s.arm, t: unit(s.pull.x) };
      s.pull = move(s.pull, SPRING.pull, dt / 4);
      s.force = move(s.force, SPRING.force, dt / 4);
      s.slack = move(s.slack, SPRING.slack, dt / 4);
      s.arm = move(s.arm, SPRING.arm, dt / 4);
    }
    m.value = s;
  });

  const pose = useDerivedValue(() => {
    const { pull, force, slack, arm } = m.value;
    const p = Math.max(-0.23, Math.min(1.18, pull.x));
    const q = unit(p);
    const xr = 82 - 21 * q + force.x + 3 * (p - q);
    const yr = 32 + slack.x * 0.18;
    return {
      xr, yr, a: arm.x, slack: slack.x,
      xl: xr - 43 * (1 - Math.min(1, p)),
      yl: yr + 3 * (1 - q) + slack.x * 0.52,
      tilt: (q - 1) * 9 + slack.x * 0.65,
      pin: unit(((1 - q) * 43) / 13),
    };
  });
  const long = from < 0;
  const left = useAnimatedProps(() => {
    const { xl, yl, tilt, a, slack } = pose.value;
    const end = `${xl - 26} ${yl - tilt * 0.44}`;
    return { d: long ? `M-95 32C-30 32 ${xl - 62} ${yl + 14 * (1 - a) + slack} ${end}` : `M-6 32C7 ${32 + slack} ${xl - 41} ${yl + 12 * (1 - a) + slack} ${end}` };
  });
  const right = useAnimatedProps(() => {
    const { xr, yr, a, slack } = pose.value;
    const start = `M${xr + 25} ${yr + 2.4 * (1 - a)}`;
    return { d: start + (long ? `C${xr + 60} ${yr + 10 * (1 - a) + slack} 150 32 215 32` : `Q${xr + 34} ${yr + 6 * (1 - a) + slack} 126 32`) };
  });
  const jack = useAnimatedStyle(() => ({ transform: [{ translateX: pose.value.xl * k }, { translateY: pose.value.yl * k }, { rotate: `${pose.value.tilt}deg` }] }));
  const socket = useAnimatedStyle(() => ({ transform: [{ translateX: pose.value.xr * k }, { translateY: pose.value.yr * k }, { rotate: `${(1 - pose.value.a) * 6}deg` }] }));
  const pins = useAnimatedStyle(() => ({ width: (3 + 13 * pose.value.pin) * k }));
  const mark = useAnimatedStyle(() => ({ opacity: unit((pose.value.pin - 0.56) * 5) }));
  const led = useAnimatedStyle(() => ({ backgroundColor: m.value.on ? C.ok : C.edge }));
  const flash = useAnimatedStyle(() => {
    const t = unit(m.value.burst / 0.42);
    const o = unit((t - 0.25) / 0.75);
    return {
      opacity: 1 - o * o * (3 - 2 * o),
      transform: [{ translateX: pose.value.xr * k }, { translateY: pose.value.yr * k }, { scale: 0.67 + 0.76 * (1 - (1 - t) ** 3) }],
    };
  });

  const half = { position: 'absolute', left: (-HALF_W - from) * k, top: (-HALF_H - TOP) * k, width: HALF_W * 2 * k, height: HALF_H * 2 * k } as const;
  const box = `${-HALF_W} ${-HALF_H} ${HALF_W * 2} ${HALF_H * 2}`;
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" pointerEvents="none" style={{ width, height: HIGH * k, marginHorizontal: -20 }}>
      <Svg width={width} height={HIGH * k} viewBox={`${from} ${TOP} ${wide} ${HIGH}`} style={{ position: 'absolute' }} fill="none" stroke={C.edge} strokeWidth={4.5} strokeLinecap="round">
        <ACable animatedProps={left} />
        <ACable animatedProps={right} />
      </Svg>
      <Animated.View style={[half, socket]}>
        <Svg width="100%" height="100%" viewBox={box}>
          <Rect x={22} y={-5} width={8} height={10} rx={3} fill={C.muted} />
          <Path d={BODY.socket} fill={C.fg} />
          <Rect x={2} y={-12} width={3} height={24} rx={1} fill={C.bg} opacity={0.14} />
        </Svg>
        <Animated.View style={[{ position: 'absolute', left: (HALF_W + 13 - 2.6) * k, top: (HALF_H - 2.6) * k, width: 5.2 * k, height: 5.2 * k, borderRadius: 2.6 * k }, led]} />
      </Animated.View>
      <Animated.View style={[half, jack]}>
        <Animated.View style={[{ position: 'absolute', left: (HALF_W - 3) * k, top: (HALF_H - 7) * k, height: 14 * k, borderRadius: 2.8 * k, backgroundColor: C.muted }, pins]} />
        <Animated.View style={[{ position: 'absolute', left: (HALF_W + 0.7) * k, top: (HALF_H - 5.6) * k }, mark]}>
          <Icon name="bluetooth" size={24 * 0.47 * k} color={C.bg} />
        </Animated.View>
        <Svg width="100%" height="100%" viewBox={box}>
          <Rect x={-30} y={-5} width={8} height={10} rx={3} fill={C.muted} />
          <Path d={BODY.jack} fill={C.fg} />
          <Rect x={-6} y={-12} width={3} height={24} rx={1} fill={C.bg} opacity={0.14} />
        </Svg>
      </Animated.View>
      <Animated.View style={[{ ...half, top: (-HALF_W - TOP) * k, height: HALF_W * 2 * k }, flash]}>
        <Svg width="100%" height="100%" viewBox={`${-HALF_W} ${-HALF_W} ${HALF_W * 2} ${HALF_W * 2}`} stroke={C.ok} strokeWidth={2.3} strokeLinecap="round">
          {RAYS.map((a) => <G key={a} rotation={a}><Path d="M0-17V-23" /></G>)}
        </Svg>
      </Animated.View>
    </View>
  );
}
