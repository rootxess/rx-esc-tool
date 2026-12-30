import { useIsFocused, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { num, t } from '../i18n';
import { useLook } from '../prefs';
import type { Throttle } from '../protocol/flipsky';
import { throttle, useSession } from '../session';
import { edit, nameOf, useTune } from '../tune';
import { C } from '../ui/colors';
import { Text } from '../ui/kit';
import { Hint, Main, SubScreen } from '../ui/parts';

/** Вольты опорного напряжения контроллера: больше на входе не бывает. */
const FULL = 3.3;
const ASK_MS = 100;
const MISSES = 5;
/** Меньший ход ручки похож на обрыв провода. */
const LEAST = 0.5;
/** Запас с обеих сторон: вольты дрожат, и отпущенная ручка не должна давать тягу. */
const SPARE = 0.05;

export default function ThrottleScreen() {
  useLook();
  const tune = useTune();
  const focused = useIsFocused();
  const router = useRouter();
  const ready = useSession((s) => s.phase === 'ready');
  const active = useSession((s) => s.active);
  const [now, setNow] = useState<Throttle | null>(null);
  const [silent, setSilent] = useState(false);
  const [step, setStep] = useState<'start' | 'rest' | 'press' | 'done' | 'flat'>('start');
  const [rest, setRest] = useState(0);
  const [full, setFull] = useState(0);

  useEffect(() => {
    if (!focused || !ready) return setNow(null);
    let on = true;
    let missed = 0;
    void (async () => {
      while (on) {
        const v = await throttle();
        if (!on) return;
        missed = v ? 0 : missed + 1;
        if (v) setNow(v);
        setSilent(missed >= MISSES);
        if (missed >= MISSES) setNow(null);
        await new Promise((r) => setTimeout(r, ASK_MS));
      }
    })();
    return () => void (on = false);
  }, [focused, ready, active]);

  const r = tune?.r;
  const range = (a: string, b: string) => (r?.has(a) && r.has(b) ? ([tune!.value(a), tune!.value(b)] as const) : null);
  const vol = (x: number) => `${num(x, 2)} ${t.v}`;
  const input = r?.has('input_signal_type') ? r.at('input_signal_type') : null;
  const can = !!range('adc1_voltage_min', 'adc1_voltage_max');
  const texts = {
    start: [t.calHead, t.calText, t.calGo],
    rest: [t.calRest, t.calRestText, t.calNext],
    press: [t.calPress, t.calPressText, t.calNext],
    done: [t.calDone(vol(rest), vol(full)), t.calDoneText, t.calAdd],
    flat: [t.calHead, t.calFlat, t.calAgain],
  }[step];
  const next = () => {
    if (step === 'done') {
      edit({ adc1_voltage_min: rest, adc1_voltage_max: full });
      return router.replace('/compare');
    }
    if (!now) return;
    if (step === 'start' || step === 'flat') setStep('rest');
    if (step === 'rest') {
      setRest(now.gas + SPARE);
      setStep('press');
    }
    if (step === 'press') {
      const top = Math.min(FULL, now.gas) - SPARE;
      setFull(top);
      setStep(top - rest < LEAST ? 'flat' : 'done');
    }
  };
  return (
    <SubScreen title={t.checkThrottle} sub={tune ? nameOf(tune.id) : undefined} foot={can ? <Main off={step !== 'done' && !now} onPress={next}>{texts[2]}</Main> : undefined}>
      <Volts name={t.gas} v={now?.gas} range={range('adc1_voltage_min', 'adc1_voltage_max')} />
      <Volts name={t.brake} v={now?.brake} range={range('adc2_voltage_min', 'adc2_voltage_max')} />
      {input && <Hint>{t.inputIs(r!.show(input, tune!.now.input_signal_type))}</Hint>}
      {!ready ? <Hint>{t.connectFirst}</Hint> : silent && <Hint>{t.gasSilent}</Hint>}
      {can && (
        <View accessibilityLiveRegion="polite" className="px-1">
          <Text className="font-semibold text-xl leading-6">{texts[0]}</Text>
          <Text className="text-base leading-[23px] mt-1.5" style={{ color: C.soft }}>{texts[1]}</Text>
          {(step === 'rest' || step === 'press') && <Text className="text-base leading-[23px] mt-1.5" style={{ color: C.warn }}>{t.calDanger}</Text>}
        </View>
      )}
    </SubScreen>
  );
}

function Volts({ name, v, range }: { name: string; v?: number; range: readonly [number, number] | null }) {
  const at = (x: number) => Math.min(1, Math.max(0, x / FULL)) * 100;
  const vol = (x: number) => `${num(x, 2)} ${t.v}`;
  return (
    <View accessible className="rounded-3xl bg-surface p-4">
      <View className="flex-row items-baseline justify-between">
        <Text className="font-medium text-base">{name}</Text>
        <Text className="font-medium text-[28px] leading-[34px]" style={{ fontVariant: ['tabular-nums'] }}>{v === undefined ? '–' : num(v, 2)}<Text className="text-base text-muted"> {t.v}</Text></Text>
      </View>
      <View className="h-4 rounded-full bg-default mt-3.5 mb-2.5">
        {range && <View className="absolute top-0 bottom-0 rounded-full" style={{ left: `${at(range[0])}%`, width: `${Math.max(0, at(range[1]) - at(range[0]))}%`, backgroundColor: C.segment }} />}
        {v !== undefined && <View className="absolute rounded-full bg-foreground" style={{ top: -4, bottom: -4, width: 4, marginLeft: -2, left: `${at(v)}%` }} />}
      </View>
      {range && <Text className="text-sm text-muted">{t.restPress(vol(range[0]), vol(range[1]))}</Text>}
    </View>
  );
}
