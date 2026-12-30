import { useRouter } from 'expo-router';
import { BottomSheet, type BottomSheetRef } from 'heroui-native/bottom-sheet';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ScrollView, TextInput, View, Pressable, useWindowDimensions } from 'react-native';
import { copyOf, removeCopy } from '../copies';
import { t } from '../i18n';
import { store } from '../phone';
import { prefs, useLook, type ReadingKey, type WheelKey } from '../prefs';
import type { Settings } from '../protocol/settings';
import { choose, FD, useSession } from '../session';
import { setWheel, wheelOf } from '../trip';
import { drop, edit, nameOf, rename, rulesFor, skipped, sortSkipped, tuneOf, useTune, type Tune } from '../tune';
import { jobNow, repeatable, useJob } from '../tune/job';
import { clean, parse, type Field, type Rules, type Warning } from '../tune/rules';
import { C } from './colors';
import { useReadings } from './dash-data';
import { Icon, Text } from './kit';
import { Card, Choice, Danger, Flip, IconButton, Main, Row, say, Segments, Spare, Warnings } from './parts';

type Sheet =
  | { kind: 'edit'; key: string }
  | { kind: 'wheel'; key: WheelKey }
  | { kind: 'who' }
  | { kind: 'leave'; to: number }
  | { kind: 'name'; id: number }
  | { kind: 'repeat' }
  | { kind: 'tile'; at: number }
  | { kind: 'dash' }
  | { kind: 'remove'; copy: string };
const sheet = store({ open: null as Sheet | null, n: 0 });
export const show = (open: Sheet) => sheet.set({ open, n: sheet.get().n + 1 });
const hide = store({ go: () => {} });
const shut = () => hide.get().go();

/** Другой контроллер. С черновиком сначала спрашиваем, что с ним делать. */
export function switchTo(id: number, draft: Settings) {
  if (Object.keys(draft).length) show({ kind: 'leave', to: id });
  else void choose(id);
}
export function pickController(ids: number[], active: number, draft: Settings) {
  if (ids.length === 2) switchTo(ids.find((x) => x !== active)!, draft);
  else show({ kind: 'who' });
}

/** Перенос на другой контроллер: только черновик и сравнение, записывает человек. */
export function useRepeat() {
  const router = useRouter();
  return async (id: number) => {
    await choose(id);
    const found = repeatable(id);
    if (!found) return;
    const r = rulesFor(jobNow()!.version);
    drop(id);
    edit(found.values, id);
    skipped.set({ id, ...sortSkipped(tuneOf(id)!.r, r, found.skipped) });
    router.replace('/compare');
  };
}

export function Sheets() {
  useLook();
  const { open, n } = sheet.use((s) => s);
  const ref = useRef<BottomSheetRef>(null);
  const { height } = useWindowDimensions();
  useEffect(() => {
    hide.set({ go: () => void ref.current?.dismiss() });
  }, []);
  useEffect(() => {
    if (open) void ref.current?.present();
  }, [open, n]);
  return (
    <BottomSheet ref={ref} detents={['auto']} maxContentHeight={height * 0.92} cornerRadius={32} grabber={false} backgroundColor={C.surface} onDidDismiss={() => sheet.set({ open: null })}>
      <BottomSheet.Content className="p-0">
        <View className="px-5 pt-[18px] pb-6 gap-3.5" key={n}>{open && <Body open={open} />}</View>
      </BottomSheet.Content>
    </BottomSheet>
  );
}

function Body({ open }: { open: Sheet }) {
  switch (open.kind) {
    case 'edit': return <Setting name={open.key} />;
    case 'wheel': return <WheelEdit name={open.key} />;
    case 'who': return <Who />;
    case 'leave': return <Leave to={open.to} />;
    case 'name': return <Name id={open.id} />;
    case 'repeat': return <Repeat />;
    case 'tile': return <Tile at={open.at} />;
    case 'dash': return <DashSet wide={false} />;
    case 'remove': return <Remove copy={open.copy} />;
  }
}

const Head = ({ name, note, label, onClose = shut }: { name: string; note?: string; label?: string; onClose?: () => void }) => (
  <View className="flex-row items-start gap-3">
    <View className="flex-1 pt-1.5">
      <Text accessibilityRole="header" className="font-semibold text-xl leading-6">{name}</Text>
      {!!note && <Text className="text-sm text-muted mt-1">{note}</Text>}
    </View>
    <IconButton icon="close" name={label ?? t.close} onPress={onClose} />
  </View>
);
const Say = ({ children }: { children: ReactNode }) => <Text className="text-[15px] leading-[21px]" style={{ color: C.soft }}>{children}</Text>;
/** Длинный список прокручивается внутри шторки. */
const Rolls = ({ children }: { children: ReactNode }) => {
  const { height } = useWindowDimensions();
  return <View className="rounded-[20px] bg-default overflow-hidden"><ScrollView nestedScrollEnabled style={{ maxHeight: height * 0.5 }}>{children}</ScrollView></View>;
};

function Setting({ name: key }: { name: string }) {
  const tune = useTune();
  if (!tune?.r.has(key)) return <Head name={t.lost} />;
  return <Editor tune={tune} name={key} />;
}

function Editor({ tune, name: key }: { tune: Tune; name: string }) {
  const { r, now, context } = tune;
  const p = r.at(key);
  const was = now[key];
  const start = tune.value(key);
  const en = prefs.get().lang === 'en';
  const terms = en || prefs.get().terms === 'en';
  const minus = r.flip(p);
  const note = en ? (minus ? t.minusThere : '') : terms ? p.name + (minus ? t.minusThere : '') : (tune.version === FD ? t.farName : t.flipskyName)(r.short(p)) + (minus ? t.flipskyMinus : '');
  const locked = r.locked(key);
  const [pick, setPick] = useState(start);
  const done = (v: number) => {
    edit({ [key]: v });
    shut();
  };
  const head = <Head name={r.name(p)} note={note} label={t.closeSame} />;
  // Подсказки есть только на русском
  const hint = !en && !!p.hint && <Say>{p.hint}</Say>;
  if (locked)
    return (
      <>
        {head}
        {hint}
        <View className="rounded-[20px] bg-default px-[18px] py-3.5">
          <Text className="text-sm" style={{ color: C.soft }}>{t.inController}</Text>
          <Text className="font-medium text-[28px] leading-9">{r.show(p, was)}</Text>
        </View>
        <View className="flex-row gap-3 px-1">
          <Icon name="lock" color={C.soft} />
          <View className="flex-1">
            <Text className="font-semibold text-[17px]">{t.oneLocked}</Text>
            <Say>{locked}</Say>
          </View>
        </View>
      </>
    );
  if (p.type === 'number')
    return (
      <>
        {head}
        {hint}
        <Number r={r} p={p} start={start} was={was} warn={(v) => r.warnings(p, v, context)} done={done} label={(v) => (v === was ? t.keepAsIs : t.toDraft)} nowLabel={t.inController} />
      </>
    );
  const warn = r.warnings(p, pick, context);
  const bad = warn.some((w) => w.level === 'stop');
  return (
    <>
      {head}
      {hint}
      <Rolls>
        {r.options(p).map((name, i) => <Choice key={i} name={name} first={!i} on={i === pick} tag={i === was ? t.nowTag : ''} onPress={() => setPick(i)} />)}
      </Rolls>
      <Warnings list={warn} />
      <Main off={bad} onPress={() => done(pick)}>{pick === was ? t.keepAsIs : t.toDraft}</Main>
    </>
  );
}

const HOLD_MS = 420;
const REPEAT_MS = 90;
/** Дольше этого числа шагов кнопка бежит впятеро быстрее. */
const FAST_AFTER = 25;

type NumberProps = { r: Rules; p: Field; start?: number; was?: number; warn(v: number): Warning[]; done(v: number): void; label(v: number): string; nowLabel: string };
/** Ввод числа: поле, шаги с удержанием, пределы и предупреждения. */
function Number({ r, p, start, was, warn, done, label, nowLabel }: NumberProps) {
  const [text, setText] = useState(start === undefined ? '' : r.nf(r.size(p, start)));
  const [edge, setEdge] = useState('');
  const live = useRef(text);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const type = (s: string, e = '') => {
    live.current = s;
    setText(s);
    setEdge(e);
  };
  const raw = parse(text);
  const blank = isNaN(raw);
  const v = r.flip(p) ? -Math.abs(raw) || 0 : raw;
  const [lo, hi] = r.limits(p);
  const example = p.example ?? r.size(p, was ?? p.min ?? 0);
  const list: Warning[] = blank ? [{ level: text ? 'stop' : 'note', text: t.enterNumber(r.nf(example)) }] : warn(v);
  const red = list.some((w) => w.level === 'stop');
  const bad = blank || red;
  const shown: Warning[] = edge && !bad ? [{ level: 'note', text: edge }, ...list] : list;

  const bump = (d: number) => {
    const at = parse(live.current);
    const x = clean((isNaN(at) ? example : at) + d);
    const y = Math.min(hi, Math.max(lo, x));
    type(r.nf(y), y === x ? '' : t.edge(r.show(p, r.flip(p) ? -y : y)));
  };
  const press = (d: number) => {
    bump(d);
    let n = 0;
    const run = () => {
      bump(d * (++n > FAST_AFTER ? 5 : 1));
      timer.current = setTimeout(run, REPEAT_MS);
    };
    timer.current = setTimeout(run, HOLD_MS);
  };
  const stop = () => clearTimeout(timer.current);
  const step = p.step ?? 1;
  const big = clean(step * 10);
  const unit = r.unit(p.unit);
  const facts: [string, string][] = [
    [nowLabel, was === undefined ? '–' : r.show(p, was)],
    [t.step, r.nf(step)],
    [t.allowed, `${r.nf(lo)} – ${r.nf(hi)}`],
  ];
  return (
    <>
      <View className="flex-row items-center h-[72px] rounded-[20px] bg-default px-[18px] border-2" style={{ borderColor: red ? C.stop : C.segment }}>
        <TextInput
          accessibilityLabel={p.name}
          value={text}
          onChangeText={(s) => type(s)}
          onSubmitEditing={() => bad || done(v)}
          keyboardType="decimal-pad"
          inputMode="decimal"
          selectTextOnFocus
          maxLength={14}
          textAlignVertical="center"
          className="flex-1 h-full p-0 font-medium text-[36px] text-foreground"
          style={{ fontVariant: ['tabular-nums'], includeFontPadding: false }}
        />
        {!!unit && <Text className="text-xl text-muted">{unit}</Text>}
      </View>
      <View className="flex-row gap-2">
        {[-big, -step, step, big].map((d) => (
          <Pressable
            key={d}
            accessibilityRole="button"
            accessibilityLabel={d > 0 ? t.add(r.nf(d)) : t.sub(r.nf(-d))}
            onPressIn={() => press(d)}
            onPressOut={stop}
            className="flex-1 h-14 rounded-[20px] bg-default items-center justify-center active:opacity-70"
          >
            <Text maxFontSizeMultiplier={1.2} className="font-medium text-base">{(d > 0 ? '+' : '−') + r.nf(Math.abs(d))}</Text>
          </Pressable>
        ))}
      </View>
      <View className="flex-row gap-2">
        {facts.map(([k, x], i) => (
          <View key={k} style={{ flex: i === 1 ? 0.7 : 1.3 }}>
            <Text className="text-sm text-muted">{k}</Text>
            <Text className="font-medium text-base">{x}</Text>
          </View>
        ))}
      </View>
      <Warnings list={shown} />
      <Main off={bad} onPress={() => done(v)}>{label(v)}</Main>
    </>
  );
}

const WHEEL: Record<WheelKey, Partial<Field>> = {
  poles: { min: 1, max: 60, step: 1, example: 15, unit: '' },
  ratio: { min: 0.5, max: 30, step: 0.1, example: 1, unit: '' },
  wheel: { min: 80, max: 800, step: 1, example: 280, unit: 'мм' },
};
export const wheelText = (key: WheelKey) => ({ name: { poles: t.poles, ratio: t.ratio, wheel: t.wheel }[key], note: { poles: t.polesNote, ratio: t.ratioNote, wheel: t.wheelNote }[key] });
function WheelEdit({ name: key }: { name: WheelKey }) {
  const { name, note } = wheelText(key);
  const r = rulesFor('1.7');
  const p: Field = { key, name, en: '', unit: '', hint: '', type: 'number', group: '', ...WHEEL[key] };
  const now = wheelOf()[key];
  const none = { now: {}, draft: {}, id: 0, others: [], known: {} };
  return (
    <>
      <Head name={name} note={t.staysInPhone} label={t.closeSame} />
      <Say>{note}</Say>
      <Number r={r} p={p} start={now} was={now} warn={(v) => r.warnings(p, v, none)} done={(v) => (setWheel({ [key]: v }), shut())} label={() => t.ready} nowLabel={t.nowIs} />
    </>
  );
}

function Who() {
  const tune = useTune();
  const ids = useSession((s) => s.ids);
  const active = useSession((s) => s.active);
  return (
    <>
      <Head name={t.chooseWho} />
      <Rolls>
        {ids.map((id, i) => (
          <Choice key={id} first={!i} on={id === active} name={nameOf(id)} note={i ? t.viaCan : t.viaBluetooth} onPress={() => (id !== active && Object.keys(tune?.draft ?? {}).length ? show({ kind: 'leave', to: id }) : (void choose(id), shut()))} />
        ))}
      </Rolls>
    </>
  );
}

function Leave({ to }: { to: number }) {
  const tune = useTune();
  const router = useRouter();
  if (!tune) return null;
  return (
    <>
      <Head name={t.notWritten(Object.keys(tune.draft).length)} />
      <Say>{t.leaveText(nameOf(tune.id), nameOf(to))}</Say>
      <Main onPress={() => (shut(), router.navigate('/compare'))}>{t.leaveWrite}</Main>
      <Spare onPress={() => (drop(), void choose(to), shut())}>{t.leaveDrop(nameOf(to))}</Spare>
    </>
  );
}

function Name({ id }: { id: number }) {
  const ids = useSession((s) => s.ids);
  const device = useSession((s) => s.key);
  const [text, setText] = useState(prefs.get().names[device]?.[id] ?? '');
  const name = text.trim();
  const taken = !!name && ids.some((x) => x !== id && nameOf(x).toLowerCase() === name.toLowerCase());
  const save = () => {
    if (taken) return;
    rename(id, name);
    shut();
  };
  return (
    <>
      <Head name={t.nameHead} />
      <Say>{t.nameNote(id)}</Say>
      <View className="h-[60px] justify-center rounded-[20px] bg-default px-[18px] border-2" style={{ borderColor: taken ? C.stop : C.segment }}>
        <TextInput accessibilityLabel={t.nameHead} value={text} onChangeText={setText} onSubmitEditing={save} maxLength={16} placeholder={t.nameOwn} placeholderTextColor={C.muted} returnKeyType="done" textAlignVertical="center" className="h-full p-0 font-medium text-[20px] text-foreground" style={{ includeFontPadding: false }} />
      </View>
      {taken && <Text accessibilityLiveRegion="polite" className="text-sm text-danger">{t.nameTaken}</Text>}
      <View className="flex-row gap-2">
        {t.nameChips.map((c) => (
          <Pressable key={c} accessibilityRole="button" onPress={() => setText(c)} className="flex-1 h-11 rounded-2xl bg-default items-center justify-center active:opacity-70">
            <Text maxFontSizeMultiplier={1.2} className="font-medium text-sm">{c}</Text>
          </Pressable>
        ))}
      </View>
      <Main off={taken} onPress={save}>{name ? t.save : t.keepNumber(id)}</Main>
    </>
  );
}

/** Контроллеры, на которых есть что повторить. */
export function useTargets(): { id: number; n: number }[] {
  useJob();
  useTune();
  const ids = useSession((s) => s.ids);
  return ids.map((id) => ({ id, n: Object.keys(repeatable(id)?.values ?? {}).length })).filter((x) => x.n);
}
function Repeat() {
  const targets = useTargets();
  const repeat = useRepeat();
  return (
    <>
      <Head name={t.repeatOther} />
      <Say>{t.repeatNote}</Say>
      <Rolls>{targets.map((x, i) => <Row key={x.id} first={!i} name={nameOf(x.id)} note={t.nChanges(x.n)} onPress={() => (shut(), void repeat(x.id))} />)}</Rolls>
    </>
  );
}

/** Горизонтально «Приборы» показывают этот выбор сбоку, а не шторкой. */
export function Tile({ at, close = shut }: { at: number; close?: () => void }) {
  const { all } = useReadings();
  const tiles = prefs.use((s) => s.tiles);
  const put = (k: ReadingKey) => {
    // Показание уже на другой плитке: меняем их местами
    prefs.set({ tiles: tiles.map((x, i) => (i === at ? k : x === k ? tiles[at] : x)) });
    close();
  };
  return (
    <>
      <Head name={t.whatToShow} onClose={close} />
      <Say>{t.whatToShowNote}</Say>
      <Rolls>{(Object.keys(all) as ReadingKey[]).map((k, i) => <Choice key={k} first={!i} on={tiles[at] === k} name={all[k]!.name} note={`${all[k]!.value} ${all[k]!.unit}`} onPress={() => put(k)} />)}</Rolls>
    </>
  );
}

export function DashSet({ wide, close = shut }: { wide: boolean; close?: () => void }) {
  const see = prefs.use((s) => s.show);
  const set = (x: Partial<typeof see>) => prefs.set({ show: { ...see, ...x } });
  return (
    <>
      <Head name={t.onScreen} onClose={close} />
      <Say>{t.onScreenNote}</Say>
      <Card>
        <View className="bg-default">
          <Flip first name={t.scalePower} on={see.power} onChange={(power) => set({ power })} />
          <Flip name={t.scaleDuty} on={see.duty} onChange={(duty) => set({ duty })} />
          {!wide && <Flip name={t.trip} note={t.tripNote} on={see.trip} onChange={(trip) => set({ trip })} />}
        </View>
      </Card>
      <Say>{t.tilesCount}</Say>
      <Segments label={t.tilesCount} value={String(see.tiles)} options={[['0', t.noTiles], ['2', '2'], ['4', '4']]} onChange={(n) => set({ tiles: +n })} />
    </>
  );
}

function Remove({ copy }: { copy: string }) {
  const router = useRouter();
  if (!copyOf(copy)) return null;
  return (
    <>
      <Head name={t.removeCopy} />
      <Say>{t.removeAsk}</Say>
      <Danger onPress={() => (shut(), router.back(), removeCopy(copy), say(t.copyGone))}>{t.removeCopy}</Danger>
    </>
  );
}
