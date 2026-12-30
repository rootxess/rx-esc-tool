import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { t } from '../i18n';
import { buzz } from '../session';
import { C } from './colors';
import { Text } from './kit';
import { Main, Spare } from './parts';

const HOLD_MS = 1500;
/** Насколько палец может уйти с кнопки, пока это ещё нажатие. */
const SLIP = 16;

/** Запись начинается, когда кнопку держали до конца и отпустили на ней. shut: почему сейчас нельзя. */
export function Hold({ n, shut, onDone }: { n: number; shut: string; onDone: () => void }) {
  const [phase, setPhase] = useState<'rest' | 'press' | 'full'>('rest');
  const [hint, setHint] = useState('');
  /** С экранным диктором держать кнопку нельзя: вместо удержания второй вопрос. */
  const [asking, setAsking] = useState(false);
  const box = useRef({ w: 0, h: 0 });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const live = useRef(phase);
  const fill = useSharedValue(0);
  const to = (p: typeof phase) => {
    live.current = p;
    setPhase(p);
  };
  const drop = (why: string) => {
    clearTimeout(timer.current);
    cancelAnimation(fill);
    fill.value = withTiming(0, { duration: 160 });
    to('rest');
    setHint(why);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!shut) return;
    setAsking(false);
    if (live.current !== 'rest') drop('');
  }, [shut]);
  const paint = useAnimatedStyle(() => ({ width: `${fill.value * 100}%` }));
  const start = () => {
    if (shut) return;
    setHint('');
    to('press');
    fill.value = withTiming(1, { duration: HOLD_MS, easing: Easing.linear });
    timer.current = setTimeout(() => {
      to('full');
      buzz(40);
    }, HOLD_MS);
  };
  const outside = (x: number, y: number) => x < -SLIP || y < -SLIP || x > box.current.w + SLIP || y > box.current.h + SLIP;

  if (asking && !shut)
    return (
      <View className="gap-2.5">
        <Main onPress={onDone}>{t.writeN(n)}</Main>
        <Spare onPress={() => setAsking(false)}>{t.dontWrite}</Spare>
      </View>
    );
  const label = shut ? t.writeShut : phase === 'full' ? t.letGo : t.holdToWrite(n);
  return (
    <View className="gap-2.5">
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={shut ? t.writeShut : t.writeN(n)}
        accessibilityState={{ disabled: !!shut }}
        onAccessibilityTap={() => !shut && setAsking(true)}
        onLayout={(e) => (box.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
        onStartShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={start}
        onResponderMove={(e) => live.current !== 'rest' && outside(e.nativeEvent.locationX, e.nativeEvent.locationY) && drop(t.hintAway)}
        onResponderRelease={() => {
          if (live.current === 'full') {
            drop('');
            onDone();
          } else if (live.current === 'press') drop(t.hintShort);
        }}
        onResponderTerminate={() => live.current !== 'rest' && drop(t.hintAway)}
        className="h-14 rounded-full overflow-hidden items-center justify-center"
        style={{ backgroundColor: shut ? C.fill : C.accent }}
      >
        <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: C.hold }, paint]} />
        <View pointerEvents="none"><Text maxFontSizeMultiplier={1.3} className="font-medium text-lg" style={{ color: shut ? C.muted : C.onAccent }}>{label}</Text></View>
      </View>
      <Text accessibilityLiveRegion="polite" className="text-sm text-muted text-center">{shut || (phase === 'full' ? t.hintFull : phase === 'rest' && hint ? hint : t.hintRest)}</Text>
    </View>
  );
}
