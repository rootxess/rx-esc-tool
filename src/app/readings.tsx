import { View } from 'react-native';
import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { fault, num, t } from '../i18n';
import { useLook } from '../prefs';
import type { Throttle } from '../protocol/flipsky';
import { throttle, useSession } from '../session';
import { speedOf } from '../trip';
import { nameOf } from '../tune';
import { MILE } from '../ride';
import { prefs } from '../prefs';
import { STALE_MS, useNow } from '../ui/clock';
import { Text } from '../ui/kit';
import { Card, SubScreen } from '../ui/parts';
import { turns } from '../ui/scale';
import { Banners } from '../ui/screen';

export default function Readings() {
  useLook();
  const live = useSession((s) => s.live);
  const at = useSession((s) => s.liveAt);
  const active = useSession((s) => s.active);
  const ready = useSession((s) => s.phase === 'ready');
  const miles = prefs.use((s) => s.miles);
  const now = useNow();
  const focused = useIsFocused();
  const [volts, setVolts] = useState<Throttle | null>(null);
  useEffect(() => {
    if (!focused || !ready) return;
    const i = setInterval(() => void throttle().then((v) => v && setVolts(v)), 500);
    return () => clearInterval(i);
  }, [focused, ready]);
  if (!live) return <SubScreen title={t.allReadings}><Text className="text-base">{t.connectFirst}</Text></SubScreen>;
  const speed = speedOf(live);
  const rows: [string, string][] = [
    [t.power, `${num(live.volts * live.batteryAmps)} ${t.watt}`],
    ...(speed === null ? [] : [[t.speed, `${num(speed * (miles ? MILE : 1), 1)} ${miles ? t.mph : t.kmh}`] as [string, string]]),
    [t.volts, `${num(live.volts, 2)} ${t.v}`],
    [t.batteryAmps, `${num(live.batteryAmps, 1)} ${t.a}`],
    [t.motorAmps, `${num(live.motorAmps, 1)} ${t.a}`],
    [t.erpm, turns(live.erpm)],
  ];
  if (live.duty !== undefined) rows.push([t.duty, `${num(live.duty * 100, 1)} %`]);
  if (live.charge !== undefined) rows.push([t.charge, `${num(live.charge)} %`]);
  rows.push([live.charge === undefined ? t.tMos : t.tMosFar, `${num(live.tMos, 1)} °C`]);
  if (live.tMotor !== undefined) rows.push([t.tMotor, `${num(live.tMotor, 1)} °C`]);
  if (volts) rows.push([t.gasVolts, `${num(volts.gas, 2)} ${t.v}`], [t.brakeVolts, `${num(volts.brake, 2)} ${t.v}`]);
  if (live.angle !== undefined) rows.push([t.angle, `${num(live.angle)}°`]);
  if (live.load !== undefined) rows.push([t.load, `${num(live.load, 1)} %`]);
  rows.push(live.faults?.length ? [t.faultsNow, live.faults.map((x) => fault(x)[0]).join(', ')] : [t.faultCode, live.fault ? `${live.fault}, ${fault(live.fault)[0].toLowerCase()}` : t.faultNone]);
  const old = !ready || now - at > STALE_MS;
  return (
    <SubScreen title={t.allReadings} sub={old ? t.lastReadings(Math.max(0, Math.round((now - at) / 1000))) : nameOf(active)}>
      <Banners />
      <Card>
        {rows.map(([k, v], i) => (
          <View key={k} accessible className={`flex-row justify-between gap-3 px-4 py-3.5 ${i ? 'border-t border-separator' : ''}`}>
            <Text className="text-base text-muted shrink">{k}</Text>
            <Text className={`font-medium text-base text-right shrink ${old ? 'text-muted' : ''}`} style={{ fontVariant: ['tabular-nums'] }}>{v}</Text>
          </View>
        ))}
      </Card>
    </SubScreen>
  );
}
