import { useRouter } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { num, t } from '../i18n';
import { phone } from '../phone';
import { prefs } from '../prefs';
import { topWatts } from '../tune/limits';
import { nameOf } from '../tune';
import { zeroTrip } from '../trip';
import { C } from './colors';
import { useReadings, type Reading } from './dash-data';
import { Icon, Text } from './kit';
import { IconButton, say, Spare } from './parts';
import { DUTY, moving, roof, Scale } from './scale';
import { DashSet, show, Tile as Pick } from './sheets';

const SOFT = '#b4b4bb';
const TAB = { fontVariant: ['tabular-nums' as const] };
/** Ширина цифры и запятой в долях высоты шрифта. */
const wide = (s: string) => [...s].reduce((a, c) => a + (/\d/.test(c) ? 0.58 : 0.28), 0);

export function Dash() {
  const { width, height } = useWindowDimensions();
  return width > height ? <Wide /> : <Tall />;
}

function useDash() {
  const r = useReadings();
  const see = prefs.use((s) => s.show);
  const tiles = prefs.use((s) => s.tiles);
  const { regen, word } = moving(r.watts, r.live?.erpm ?? 0);
  const main = r.alert?.big ?? (r.speed === null ? num(Math.abs(r.watts)) : num(r.speed));
  const unit = r.alert?.big ? r.alert.unit! : r.speed === null ? t.watt : r.speedUnit;
  // Плитки, которых контроллер не даёт, пропускаем
  const shown = tiles.map((k, at) => ({ k, at, x: r.all[k] })).filter((x) => x.x).slice(0, see.tiles);
  const side = r.lost ? t.ago(r.age) : word;
  return { ...r, see, shown, main, unit, side, regen, ink: r.alert ? r.alert.tone : r.lost ? C.muted : C.fg };
}
type D = ReturnType<typeof useDash>;

/** На ходу и при тревоге лишних кнопок нет. */
function Head({ d, onSet, turn }: { d: D; onSet: () => void; turn: () => void }) {
  const router = useRouter();
  const bad = d.lost || d.silent.length > 0;
  return (
    <View className="flex-row items-center gap-3">
      <IconButton icon="chevron-left" size={24} name={t.back} onPress={() => (router.canGoBack() ? router.back() : router.replace('/live'))} />
      <View accessible accessibilityLiveRegion="polite" className="flex-1">
        <Text numberOfLines={1} className="font-semibold text-[17px] leading-[21px]">{d.many ? t.controllers(d.ids.length) : nameOf(d.ids[0] ?? 0)}</Text>
        <View className="flex-row items-center gap-1.5">
          <View className="w-2 h-2 rounded-full" style={{ backgroundColor: bad ? C.stop : C.ok }} />
          <Text numberOfLines={1} className="text-sm text-muted shrink">{d.lost ? t.lost : d.silent.length ? t.isSilent(d.silent.map(nameOf).join(', ')) : t.online}</Text>
        </View>
      </View>
      {!!d.alert?.big && <Text maxFontSizeMultiplier={1} className="font-medium text-[26px] leading-8" style={TAB}>{d.speed === null ? `${num(Math.abs(d.watts))} ${t.watt}` : `${num(d.speed)} ${d.speedUnit}`}</Text>}
      {!d.alert && <IconButton icon="sliders" name={t.onScreen} onPress={onSet} />}
      <IconButton icon="sync" size={22} name={t.turnScreen} onPress={turn} />
    </View>
  );
}

/** Главное число занимает всё место, которое осталось от остального. */
function Big({ d, max }: { d: D; max: number }) {
  const [box, setBox] = useState([0, 0]);
  const [w, h] = box;
  const size = Math.floor(Math.min(max, (w - 60) / wide(d.main), (h - (d.alert ? 118 : 74)) / 0.86));
  return (
    <View className="flex-1 items-center justify-center" style={{ minHeight: 190 }} onLayout={(e) => setBox([e.nativeEvent.layout.width, e.nativeEvent.layout.height])}>
      {d.alert && (
        <View accessibilityRole="alert" className="flex-row items-center gap-2 mb-2">
          <Icon name="alert-triangle" size={26} color={d.alert.tone} />
          <Text className="font-semibold text-[22px] leading-[26px] shrink text-center" style={{ color: d.alert.tone }}>{d.alert.head}</Text>
        </View>
      )}
      {size > 20 && (
        <Text maxFontSizeMultiplier={1} numberOfLines={1} className="font-medium" style={{ ...TAB, fontSize: size, lineHeight: Math.round(size * 1.06), marginVertical: -Math.round(size * 0.1), letterSpacing: -size * 0.05, color: d.ink }}>{d.main}</Text>
      )}
      <Text className="font-medium text-2xl leading-7 mt-2.5">{d.unit}</Text>
      {d.alert ? <Text className="text-base leading-[21px] text-center mt-1" style={{ color: C.soft }}>{d.alert.text}</Text> : <Text className="font-medium text-[17px] leading-[22px]" style={{ color: d.regen && !d.lost ? C.regen : C.muted }}>{d.side}</Text>}
    </View>
  );
}

function useScales(d: D) {
  const { top, ...marks } = roof(topWatts(d.ids));
  const only = d.silent.length && d.many ? ` ${d.ids.filter((x) => !d.silent.includes(x)).map((x) => `№${x}`).join(', ')}` : '';
  const list = [];
  // Без скорости мощность уже показана крупно
  if (d.see.power) list.push({ key: 'p', name: t.power + only, tail: d.lost || !d.trip.peak ? '' : t.peak(`${num(d.trip.peak)} ${t.watt}`), value: d.speed === null && !d.alert?.big ? '' : num(Math.abs(d.watts)), unit: t.watt, scale: { ...marks, share: Math.abs(d.watts) / top, color: d.regen ? C.regen : C.fg, peak: d.trip.peak / top } });
  if (d.see.duty && d.duty !== undefined) list.push({ key: 'd', name: d.many && !only ? t.dutyMost : t.duty + only, tail: '', value: num(d.duty), unit: '%', scale: { ...DUTY, share: d.duty / 100, color: C.fg } });
  return list;
}
const Unit = ({ children, size = 16 }: { children: ReactNode; size?: number }) => <Text style={{ fontSize: size, color: SOFT, letterSpacing: 0 }}> {children}</Text>;

function Tall() {
  const d = useDash();
  const { width } = useWindowDimensions();
  const { top, bottom } = useSafeAreaInsets();
  const router = useRouter();
  const scales = useScales(d);
  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1, gap: 12, paddingTop: top + 12, paddingBottom: bottom + 14, paddingHorizontal: 20 }}>
      <Head d={d} onSet={() => show({ kind: 'dash' })} turn={() => void phone.orient('wide')} />
      <Big d={d} max={240} />
      {scales.map((x) => (
        <View key={x.key} accessible accessibilityLabel={`${x.name} ${x.value} ${x.unit}${x.tail}`} className="gap-0.5">
          <View className="flex-row items-end justify-between px-1">
            <Text className="text-[15px] leading-5" style={{ color: SOFT }}>{x.name + x.tail}</Text>
            {!!x.value && <Text maxFontSizeMultiplier={1.1} className="font-medium text-[26px] leading-[30px]" style={{ ...TAB, color: d.lost ? C.muted : C.fg }}>{x.value}<Unit>{x.unit}</Unit></Text>}
          </View>
          <Scale width={width - 40} old={d.lost} {...x.scale} />
        </View>
      ))}
      {d.shown.length > 0 && (
        <View className="flex-row flex-wrap justify-between gap-y-2">
          {d.shown.map(({ k, at, x }, i) => <Tile key={k} x={x!} mini={i > 1} d={d} bad={d.alert?.key === k} onPress={() => show({ kind: 'tile', at })} style={{ width: '48.8%' }} />)}
        </View>
      )}
      {d.see.trip && (d.speed === null ? <NoSpeed go={() => router.push('/speed')} /> : <TripRow d={d} />)}
    </ScrollView>
  );
}

function TripRow({ d }: { d: D }) {
  return (
    <View className="rounded-3xl bg-surface px-4 pt-0.5 pb-3">
      <View className="flex-row items-center justify-between">
        <Text className="font-medium text-[15px]">{t.trip}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t.zeroTrip} onPress={() => (zeroTrip(), say(t.zeroed))} className="h-11 px-3 -mr-3 justify-center active:opacity-70">
          <Text className="font-medium text-[15px]" style={{ color: C.soft }}>{t.zero}</Text>
        </Pressable>
      </View>
      <View className="flex-row justify-between gap-2">
        {(['dist', 'time', 'use'] as const).map((k) => (
          <View key={k} accessible>
            <Text className="text-sm text-muted">{d.all[k]!.name}</Text>
            <Text maxFontSizeMultiplier={1.1} className="font-medium text-[22px] leading-7" style={TAB}>{d.all[k]!.value}<Unit size={14}>{d.all[k]!.unit}</Unit></Text>
          </View>
        ))}
      </View>
    </View>
  );
}
const NoSpeed = ({ go }: { go: () => void }) => (
  <View className="rounded-3xl bg-surface p-4 gap-3">
    <Text className="text-[15px]" style={{ color: C.soft }}>{t.setSpeedNote}</Text>
    <Spare onPress={go}>{t.setSpeed}</Spare>
  </View>
);

function Tile({ x, mini, d, bad, onPress, style }: { x: Reading; mini: boolean; d: D; bad: boolean; onPress: () => void; style: object }) {
  const ink = bad ? d.alert!.tone : d.lost ? C.muted : C.fg;
  const bar = bad ? d.alert!.tone : d.lost ? C.dim : C.heat;
  const line = (share: number, h: number) => (
    <View className="flex-1 rounded-full bg-default" style={{ height: h }}><View className="rounded-full" style={{ height: h, width: `${share * 100}%`, backgroundColor: bar }} /></View>
  );
  const name = (
    <View className="flex-row items-center gap-1">
      <Icon name={x.icon} size={mini ? 20 : 22} color={SOFT} />
      <Text numberOfLines={1} maxFontSizeMultiplier={1.1} className="flex-1 text-sm" style={{ color: SOFT }}>{x.name}</Text>
      {!!x.pair?.end && <Text maxFontSizeMultiplier={1} className="text-xs" style={{ color: SOFT }}>{x.pair.end}</Text>}
    </View>
  );
  const said = x.pair ? x.pair.rows.map((r) => `${r.n} ${r.value}`).join(', ') : `${x.value}${x.cap ? `, ${x.cap.end}` : ''}`;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${x.name} ${said} ${x.unit}. ${t.change}`} onPress={onPress} className={`rounded-3xl bg-surface py-2.5 justify-center active:opacity-70 ${mini ? 'px-3.5' : 'px-4'}`} style={[{ minHeight: mini ? 78 : 130 }, style]}>
      {name}
      {x.pair ? (
        x.pair.rows.map((r) => (
          <View key={r.n} className="mt-1">
            <View className="flex-row items-end justify-between">
              <Text maxFontSizeMultiplier={1} className="text-[13px] mb-0.5" style={{ color: SOFT }}>{r.n}</Text>
              <Text maxFontSizeMultiplier={1} className="font-medium" style={{ ...TAB, color: ink, fontSize: mini ? 24 : 38, lineHeight: mini ? 28 : 42, letterSpacing: -1 }}>{r.value}<Unit>{x.unit}</Unit></Text>
            </View>
            <View className="flex-row mt-0.5">{line(r.share, 5)}</View>
          </View>
        ))
      ) : mini ? (
        <>
          <View className="flex-row items-end justify-between">
            <Text maxFontSizeMultiplier={1} className="font-medium text-[28px] leading-[34px]" style={{ ...TAB, color: ink }}>{x.value}<Unit size={15}>{x.unit}</Unit></Text>
            {x.cap && <Text maxFontSizeMultiplier={1} className="text-[13px] mb-1" style={{ color: SOFT }}>{x.cap.end}</Text>}
          </View>
          {x.cap && <View className="flex-row mt-1">{line(x.cap.share, 4)}</View>}
        </>
      ) : (
        <>
          <Text maxFontSizeMultiplier={1} numberOfLines={1} adjustsFontSizeToFit className="font-medium" style={{ ...TAB, color: ink, fontSize: 52, lineHeight: 60, letterSpacing: -1.5 }}>{x.value}<Unit size={17}>{x.unit}</Unit></Text>
          {x.cap && <View className="flex-row items-center gap-2 mt-1">{line(x.cap.share, 5)}<Text maxFontSizeMultiplier={1} className="text-[13px]" style={{ color: SOFT }}>{x.cap.end}</Text></View>}
        </>
      )}
    </Pressable>
  );
}

function Wide() {
  const d = useDash();
  const { width, height } = useWindowDimensions();
  const edge = useSafeAreaInsets();
  /** Правая половина занята выбором: true это состав экрана, число это плитка. */
  const [panel, setPanel] = useState<true | number | null>(null);
  const scales = useScales(d);
  const left = Math.max(20, edge.left);
  const right = Math.max(20, edge.right);
  const room = width - left - right;
  const four = d.shown.length > 2;
  const aside = panel !== null ? Math.min(360, room * 0.46) : d.shown.length ? (four ? room * 0.46 : room * 0.3) : 0;
  const main = room - (aside ? aside + 20 : 0);
  useEffect(() => {
    if (d.alert) setPanel(null);
  }, [d.alert?.head]);
  return (
    <View className="flex-1 gap-2.5" style={{ paddingTop: Math.max(12, edge.top), paddingBottom: Math.max(14, edge.bottom), paddingLeft: left, paddingRight: right }}>
      <Head d={d} onSet={() => setPanel(panel === true ? null : true)} turn={() => void phone.orient('upright')} />
      <View className="flex-1 flex-row gap-5">
        <View style={{ width: main }}>
          <View className="flex-1" style={{ overflow: 'hidden' }}><Big d={d} max={height * 0.5} /></View>
          {scales.map((x) => (
            <View key={x.key} accessible accessibilityLabel={`${x.name} ${x.value} ${x.unit}`} className="flex-row items-center gap-3 self-center">
              <View style={{ width: 104 }}>
                <Text numberOfLines={1} maxFontSizeMultiplier={1} className="text-sm leading-4" style={{ color: SOFT }}>{x.key === 'd' ? t.duty : x.name}</Text>
                {!!x.value && <Text maxFontSizeMultiplier={1} className="font-medium text-[26px] leading-[30px]" style={{ ...TAB, color: d.lost ? C.muted : C.fg }}>{x.value}<Unit>{x.unit}</Unit></Text>}
              </View>
              <Scale width={Math.min(330, main - 116)} old={d.lost} {...x.scale} />
            </View>
          ))}
        </View>
        {panel !== null ? (
          <ScrollView style={{ width: aside, borderRadius: 28, backgroundColor: C.surface }} contentContainerStyle={{ padding: 14, gap: 12 }}>
            {panel === true ? <DashSet wide close={() => setPanel(null)} /> : <Pick at={panel} close={() => setPanel(null)} />}
          </ScrollView>
        ) : aside ? (
          <View style={{ width: aside, gap: 8 }}>
            {(four ? [d.shown.slice(0, 2), d.shown.slice(2)] : d.shown.map((x) => [x])).map((row, n) => (
              <View key={n} className="flex-row grow gap-2">
                {row.map(({ k, at, x }) => <Tile key={k} x={x!} mini={four && n > 0} d={d} bad={d.alert?.key === k} onPress={() => setPanel(at)} style={{ flex: 1, minHeight: 0 }} />)}
              </View>
            ))}
          </View>
        ) : null}
      </View>
    </View>
  );
}
