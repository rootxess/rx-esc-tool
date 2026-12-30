import { useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';
import { t } from '../i18n';
import { turns } from '../ui/scale';
import { useLook } from '../prefs';
import { useSession } from '../session';
import { drop, edit, nameOf, skipped, undrop, useDropped, useTune } from '../tune';
import { busy, jobNow, spins, write } from '../tune/job';
import { useUpdate } from '../update';
import { STALE_MS, useNow } from '../ui/clock';
import { C } from '../ui/colors';
import { Hold } from '../ui/hold';
import { Icon, Text } from '../ui/kit';
import { Card, Danger, IconButton, NotCarried, Spare, SubScreen, Warnings } from '../ui/parts';
import { show } from '../ui/sheets';

const RANK = { stop: 0, risk: 1, note: 2 };

export default function Compare() {
  useLook();
  const tune = useTune();
  const many = useSession((s) => s.ids.length > 1);
  const linked = useSession((s) => s.phase === 'ready');
  const all = useSession((s) => s.all);
  const dropped = useDropped();
  const kept = skipped.use((s) => s);
  const loading = useUpdate().stage === 'load';
  const router = useRouter();
  useNow();
  const sub = tune && many ? t.nothingSentFor(nameOf(tune.id)) : t.nothingSent;
  const n = Object.keys(tune?.draft ?? {}).length;
  if (!tune || !n)
    return (
      <SubScreen title={t.comparing} sub={sub}>
        <Text className="text-base px-1 mt-6" style={{ color: C.soft }}>{t.noChanges}</Text>
        {!!dropped && <Spare onPress={undrop}>{t.undoReset(dropped)}</Spare>}
      </SubScreen>
    );
  const { r, now, draft, context, id } = tune;
  const rows = Object.keys(draft)
    .map((k) => ({ k, p: r.at(k), warn: r.warnings(r.at(k), draft[k], context) }))
    .map((x) => ({ ...x, rank: Math.min(3, ...x.warn.map((w) => RANK[w.level])) }))
    .sort((a, b) => a.rank - b.rank);
  const stop = r.stops(context).length > 0;
  // Крутиться не должен ни один контроллер на шине, а данные этого обязаны быть свежими
  const erpm = Math.max(...Object.values(all).map((x) => Math.abs(x.live?.erpm ?? 0)));
  const fresh = linked && Date.now() - (all[id]?.at ?? 0) < STALE_MS;
  const spin = spins(erpm);
  const checks: [boolean, string][] = [
    [!stop, stop ? t.fixStops : t.inLimits],
    [fresh, fresh ? t.linkYes : t.linkNo],
    [!spin, spin ? t.wheelSpins(turns(erpm)) : t.wheelStill],
  ];
  const unknown = jobNow()?.stage === 'unknown';
  const shut = stop ? t.fixStops : unknown ? t.checkFirst : !fresh || busy() ? t.hintLink : spin ? t.hintSpin : loading ? t.hintBusy : '';
  const go = () => {
    skipped.set({ id: 0, own: [], absent: [] });
    void write();
    router.replace('/write');
  };
  return (
    <SubScreen title={t.comparing} sub={sub} foot={<Hold n={n} shut={shut} onDone={go} />}>
      <Card>
        {rows.map(({ k, p, warn }, i) => (
          <View key={k} className={`py-3 pl-4 pr-2 ${i ? 'border-t border-separator' : ''}`}>
            <View className="flex-row items-center gap-2">
              <Pressable accessibilityRole="button" onPress={() => show({ kind: 'edit', key: k })} className="flex-1 min-h-12 active:opacity-70">
                <Text className="text-[15px]" style={{ color: C.soft }}>{r.name(p)}</Text>
                {!!r.twin(p) && <Text className="text-sm text-muted">{r.twin(p)}</Text>}
                <Text className="text-xl leading-7" style={{ color: C.muted }}>
                  {r.show(p, now[k])}  →  <Text className="font-medium text-xl">{r.show(p, draft[k])}</Text>
                </Text>
              </Pressable>
              <IconButton clear icon="undo" name={t.undoOne(r.name(p))} onPress={() => edit({ [k]: now[k] })} />
            </View>
            {warn.length > 0 && <View className="pr-2 pt-1"><Warnings list={warn} /></View>}
          </View>
        ))}
      </Card>
      {kept.id === id && <NotCarried {...kept} />}
      <View className="gap-2 px-1">
        {checks.map(([ok, name]) => (
          <View key={name} accessible className="flex-row items-center gap-2.5">
            <Icon name={ok ? 'check-circle' : 'close-circle'} size={20} color={ok ? C.ok : C.stop} />
            <Text className="flex-1 text-[15px]" style={{ color: C.soft }}>{name}</Text>
          </View>
        ))}
      </View>
      <Danger onPress={() => drop()}>{t.resetAll}</Danger>
    </SubScreen>
  );
}
