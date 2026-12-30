import { View } from 'react-native';
import { num, t } from '../i18n';
import { prefs, useLook, type WheelKey } from '../prefs';
import { kmh, MILE } from '../ride';
import { wheelOf } from '../trip';
import { rulesFor } from '../tune';
import { C } from '../ui/colors';
import { Text } from '../ui/kit';
import { Card, Hint, Row, Section, Segments, SubScreen } from '../ui/parts';
import { show, wheelText } from '../ui/sheets';

const SAMPLE_ERPM = 25_000;
const KEYS: WheelKey[] = ['poles', 'ratio', 'wheel'];

export default function Speed() {
  useLook();
  prefs.use((s) => s.wheels);
  const miles = prefs.use((s) => s.miles);
  const w = wheelOf();
  const v = kmh(SAMPLE_ERPM, w);
  const left = KEYS.filter((k) => w[k] === undefined).length;
  const { nf, unit } = rulesFor('1.7');
  return (
    <SubScreen title={t.speed} sub={t.numbersStay}>
      <View accessibilityLiveRegion="polite" className="px-1 min-h-[84px]">
        {v === null ? (
          <>
            <Text className="font-semibold text-xl leading-[25px]">{t.left[left]}</Text>
            <Text className="text-sm text-muted mt-1.5">{t.leftNote}</Text>
          </>
        ) : (
          <>
            <Text maxFontSizeMultiplier={1.1} className="font-medium text-[56px] leading-[62px] tracking-[-2px]">{num(v * (miles ? MILE : 1))}<Text className="text-lg tracking-normal" style={{ color: C.soft }}>  {miles ? t.mph : t.kmh}</Text></Text>
            <Text className="text-sm text-muted">{t.speedAt}</Text>
          </>
        )}
      </View>
      <Card>
        {KEYS.map((k, i) => (
          <Row key={k} first={!i} {...wheelText(k)} value={w[k] === undefined ? t.notSet : nf(w[k]!) + (k === 'wheel' ? ` ${unit('мм')}` : '')} onPress={() => show({ kind: 'wheel', key: k })} />
        ))}
      </Card>
      <Section name={t.units}>
        <Segments label={t.units} value={miles ? 'mi' : 'km'} options={[['km', t.kilometers], ['mi', t.miles]]} onChange={(u) => prefs.set({ miles: u === 'mi' })} />
      </Section>
      <Hint>{t.gps}</Hint>
    </SubScreen>
  );
}
