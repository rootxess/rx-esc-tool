import { useRouter } from 'expo-router';
import { Surface } from 'heroui-native/surface';
import { useRef, useState } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop, Text as SvgText } from 'react-native-svg';
import { num, t } from '../i18n';
import { prefs } from '../prefs';
import { MILE } from '../ride';
import { connectNow, HISTORY, useSession, type Live } from '../session';
import { speedOf } from '../trip';
import { limitsOf, topWatts } from '../tune/limits';
import { STALE_MS, useNow } from './clock';
import { C } from './colors';
import { Icon, Text, type IconName } from './kit';
import { Main, Spare } from './parts';
import { Plug } from './plug';
import { moving, roof, Scale, turns } from './scale';
import { Screen, Who } from './screen';

/** Шкала нагрева кончается здесь, метка стоит на начале снижения тяги из настроек. */
const HOT = 120;

type Metric = { key: 'motorAmps' | 'batteryAmps' | 'volts' | 'duty' | 'charge'; name: string; unit: string; icon: IconName; digits: number; get: (x: Live) => number; limit?: number };

export function LiveView() {
  const live = useSession((s) => s.live);
  const at = useSession((s) => s.liveAt);
  const lost = useSession((s) => s.phase === 'lost');
  const active = useSession((s) => s.active);
  useSession((s) => s.reads);
  prefs.use((s) => s.wheels);
  const miles = prefs.use((s) => s.miles);
  const router = useRouter();
  const [picked, setPicked] = useState<Metric['key']>('motorAmps');
  const now = useNow();
  const age = Math.max(0, Math.round((now - at) / 1000));
  const old = lost || now - at > STALE_MS;
  const limits = limitsOf(active);
  const ink = old ? C.muted : C.fg;
  const speed = live && speedOf(live);
  const metrics: Metric[] = [
    { key: 'motorAmps', name: t.motorAmps, unit: t.a, icon: 'motor', digits: 0, get: (x) => x.motorAmps, limit: limits.motor },
    { key: 'batteryAmps', name: t.batteryAmps, unit: t.a, icon: 'battery', digits: 0, get: (x) => x.batteryAmps, limit: limits.battery },
    { key: 'volts', name: t.volts, unit: t.v, icon: 'lightning', digits: 1, get: (x) => x.volts },
  ];
  if (live?.duty !== undefined) metrics.push({ key: 'duty', name: t.duty, unit: '%', icon: 'pie-chart', digits: 0, get: (x) => (x.duty ?? 0) * 100 });
  if (live?.charge !== undefined) metrics.push({ key: 'charge', name: t.charge, unit: '%', icon: 'battery', digits: 0, get: (x) => x.charge ?? 0 });
  const metric = metrics.find((m) => m.key === picked) ?? metrics[0];
  const kind = useSession((s) => s.kind);
  return (
    <Screen title={t.data} right={<Who old={old} age={age} />}>
      <View className="gap-3">
        {lost ? (
          <View accessibilityLiveRegion="assertive" className="items-center">
            <Plug mode="lost" />
            <Text className="font-medium text-[26px] leading-8 tracking-[-0.5px] mt-2.5">{t.lost}</Text>
            <Text className="text-sm text-muted text-center mt-1 mb-3">{t.lostNote(age)}</Text>
            <View className="self-stretch"><Main onPress={connectNow}>{t.connectNow}</Main></View>
          </View>
        ) : (
          <Power watts={live ? live.volts * live.batteryAmps : 0} top={topWatts([active])} live={live} old={old} />
        )}
        {speed !== null && !lost && (
          <Text className="text-sm text-muted px-1 -mt-1">{t.speed} <Text className="font-medium text-base" style={{ color: ink }}>{num(speed * (miles ? MILE : 1))} {miles ? t.mph : t.kmh}</Text></Text>
        )}
        <View className="flex-row flex-wrap justify-between gap-y-2">
          {metrics.map((m) => (
            <Pressable
              key={m.key}
              accessibilityRole="button"
              accessibilityState={{ selected: m === metric }}
              onPress={() => setPicked(m.key)}
              className={`w-[48.8%] overflow-hidden rounded-[20px] px-3.5 py-2 min-h-[70px] active:opacity-70 ${m === metric ? 'bg-segment' : 'bg-surface'}`}
            >
              <View style={{ position: 'absolute', right: -16, top: -7 }}><Icon name={m.icon} size={84} fade={0.26} /></View>
              <Text className={`text-sm ${m === metric ? '' : 'text-muted'}`}>{m.name}</Text>
              <Text maxFontSizeMultiplier={1} className="font-medium text-[30px] leading-[36px]" style={{ color: ink, fontVariant: ['tabular-nums'] }}>
                {live ? num(m.get(live), m.digits) : '–'}
                <Text className="text-[15px] text-muted"> {m.unit}</Text>
              </Text>
            </Pressable>
          ))}
        </View>
        <View className="gap-2">
          <Heat name={kind === 'fardriver' ? t.mosFar : t.mosfet} value={live?.tMos} from={limits.mos} old={old} />
          {live?.tMotor !== undefined && <Heat name={t.motor} value={live.tMotor} from={limits.mot} old={old} />}
        </View>
        <Chart metric={metric} limit={metric.limit} old={old} lost={lost} />
        <View className="flex-row gap-2">
          <View className="flex-1"><Spare onPress={() => router.push('/dash')}>{t.dash}</Spare></View>
          <View className="flex-1"><Spare onPress={() => router.push('/readings')}>{t.allReadings}</Spare></View>
        </View>
      </View>
    </Screen>
  );
}

function Power({ watts, top, live, old }: { watts: number; top: number; live: Live | null; old: boolean }) {
  const width = useWindowDimensions().width - 40;
  const { top: end, ...marks } = roof(top);
  const { regen, word } = moving(watts, live?.erpm ?? 0);
  return (
    <View>
      <View className="flex-row items-end justify-between px-1">
        <Text maxFontSizeMultiplier={1} className="font-medium text-[72px] leading-[80px] tracking-[-3.2px]" style={{ color: old ? C.muted : C.fg, fontVariant: ['tabular-nums'] }}>
          {num(Math.abs(watts))}
          <Text className="text-base text-muted tracking-normal"> {t.watt}</Text>
        </Text>
        <View className="items-end mb-2.5">
          <Text className="font-medium text-base" style={{ color: old ? C.muted : regen ? C.regen : C.fg }}>{word}</Text>
          <Text className="text-sm text-muted" style={{ fontVariant: ['tabular-nums'] }}>{turns(live?.erpm ?? 0)}</Text>
        </View>
      </View>
      <View style={{ marginTop: 6 }}><Scale width={width} share={Math.abs(watts) / end} color={regen ? C.regen : C.fg} old={old} {...marks} /></View>
    </View>
  );
}

function Heat({ name, value, from, old }: { name: string; value?: number; from?: number; old: boolean }) {
  const hot = !old && from !== undefined && value !== undefined && value >= from;
  const share = Math.min(1, Math.max(0, (value ?? 0) / HOT));
  return (
    <View accessible className="flex-row items-center gap-3">
      <Text className="w-[84px] text-sm text-foreground">{name}</Text>
      <View className="flex-1 h-3 rounded-full bg-default">
        <View className="h-3 rounded-full" style={{ width: `${share * 100}%`, backgroundColor: old ? C.dim : hot ? C.stop : C.heat }} />
        {from !== undefined && <View className="absolute bg-muted" style={{ left: `${Math.min(1, from / HOT) * 100}%`, top: -4, bottom: -4, width: 2 }} />}
      </View>
      <Text maxFontSizeMultiplier={1.2} className="w-16 text-right font-medium text-xl" style={{ color: hot ? C.stop : old ? C.muted : C.fg, fontVariant: ['tabular-nums'] }}>
        {value === undefined ? '–' : num(value)}
        <Text className="text-[13px] text-muted"> °C</Text>
      </Text>
    </View>
  );
}

const PLOT = 150;
/** Линию предела показываем, когда ток дошёл до этой доли: иначе она сплющит график. */
const NEAR = 0.6;
/** Подпись предела стоит там, где линия графика её не пересекает. Пока место свободно, она никуда не прыгает. */
function freeSpot(points: [number, number][], edge: number, width: number, long: number, held: number) {
  const spots = [0, width - long - 12].flatMap((x) => [{ x, y: edge - 5 }, { x, y: edge + 15 }]);
  const free = (s: { x: number; y: number }) =>
    s.y >= 13 && s.y <= PLOT - 3 &&
    !points.some(([x, y], i) => {
      const [px, py] = points[Math.max(0, i - 1)];
      return x >= s.x - 4 && px <= s.x + long + 4 && Math.max(y, py) >= s.y - 14 && Math.min(y, py) <= s.y + 5;
    });
  const order = [held, 0, 1, 2, 3];
  const at = order.find((i) => free(spots[i])) ?? (spots[0].y >= 13 ? 0 : 1);
  return { ...spots[at], at };
}
function Chart({ metric, limit, old, lost }: { metric: Metric; limit?: number; old: boolean; lost: boolean }) {
  const history = useSession((s) => s.history);
  const width = useWindowDimensions().width - 40 - 28;
  const held = useRef(0);
  if (history.length < 2) return null;
  const ys = history.map(metric.get);
  const lo = Math.min(...ys);
  const most = Math.max(...ys);
  const near = limit !== undefined && most >= limit * NEAR;
  const hi = near ? Math.max(most, limit) : most;
  const least = metric.key === 'volts' ? 1 : 10;
  const room = Math.max(0, least - (hi - lo)) / 2;
  // Справа место для точки, иначе край срежет её половину
  const span = width - 5;
  const x = (i: number) => span - ((ys.length - 1 - i) / (HISTORY - 1)) * span;
  // Ноль лежит на нижней линии, а не висит посередине
  const floor = lo < 0 ? lo - room : Math.max(0, lo - room);
  const y = (v: number) => PLOT - 6 - ((v - floor) / (hi - lo + 2 * room)) * (PLOT - 12);
  const [from, to] = [num(lo, metric.digits), num(most, metric.digits)];
  const line = ys.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  const last = ys.length - 1;
  const label = near ? `${t.limit} ${num(limit)} ${metric.unit}` : '';
  const spot = near ? freeSpot(ys.map((v, i) => [x(i), y(v)]), y(limit), width, label.length * 7.5, held.current) : { x: 0, y: 0, at: 0 };
  held.current = spot.at;
  const ink = old ? C.muted : C.fg;
  return (
    <Surface accessible className="rounded-3xl px-3.5 py-3">
      <View className="flex-row justify-between mb-2">
        <Text className="font-medium text-base">{metric.name}</Text>
        <Text className="text-sm text-muted">{from === to ? `${to} ${metric.unit}` : t.range(from, to, metric.unit)}</Text>
      </View>
      <Svg width={width} height={PLOT} style={{ overflow: 'visible' }}>
        <Defs>
          <LinearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={C.regen} stopOpacity={0.34} />
            <Stop offset="1" stopColor={C.regen} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        {[0, 0.33, 0.67, 1].map((k) => <Line key={k} x1={0} x2={width} y1={k * PLOT} y2={k * PLOT} stroke={C.separator} />)}
        <Path d={`${line}V${PLOT}H${x(0).toFixed(1)}Z`} fill="url(#fade)" />
        {near && (
          <>
            <Path d={`M0 ${y(limit)}H${width}`} stroke={C.muted} strokeWidth={1.25} strokeDasharray="2 4" />
          </>
        )}
        <Path d={line} stroke={ink} strokeWidth={2} strokeLinejoin="round" fill="none" />
        {near && [C.surface, null].map((halo) => <SvgText key={halo ?? ''} x={spot.x} y={spot.y} fontSize={13} fontFamily="GoogleSans_400Regular" fill={halo ?? C.soft} stroke={halo ?? undefined} strokeWidth={halo ? 5 : 0} strokeLinejoin="round">{label}</SvgText>)}
        <Circle cx={x(last)} cy={y(ys[last])} r={4.5} fill={old ? C.dim : C.accent} />
      </Svg>
      <View className="flex-row justify-between mt-1.5">
        <Text className="text-[13px] text-muted">{t.secondsAgo}</Text>
        <Text className="text-[13px] text-muted">{lost ? t.broke : t.now}</Text>
      </View>
    </Surface>
  );
}
