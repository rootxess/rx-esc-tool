import Constants from 'expo-constants';
import { phone, store } from './phone';
import { note } from './session';
import { busy, riding } from './tune/job';

type File = { name: string; size: number; sha256: string };
/** Новые экраны без переустановки: update.json из того же выпуска. Подпись под ним проверяет Kotlin. */
type Screens = { version: string; build: number; native: string; screens: File };
type Release = { version: string; news: string[]; apk: File; light: Screens | null };
type GitHub = { tag_name: string; body?: string; assets: { name: string; size: number; digest?: string | null }[] };
type State = {
  stage: 'idle' | 'check' | 'last' | 'none' | 'out' | 'load' | 'ready' | 'offline';
  release: Release | null;
  got: number;
  broken: boolean;
};
const state = store<State>({ stage: 'idle', release: null, got: 0, broken: false });
export const useUpdate = () => state.use((s) => s);

const { running, bad, apk } = phone.screens();
/** Номер того, что сейчас работает: пакет экранов новее APK. */
const build = Math.max(running, apk);
const VERSION_KEY = 'screensversion';
export const version = (running && phone.read(VERSION_KEY)) || (Constants.expoConfig?.version ?? '');

export const fileOf = (r: Release): File & { kind: 'apk' | 'screens' } => (r.light ? { ...r.light.screens, kind: 'screens' } : { ...r.apk, kind: 'apk' });

const parts = (v: string) => v.replace(/^v/, '').split('.').map(Number);
function newer(a: string, b: string) {
  const [x, y] = [parts(a), parts(b)];
  const i = x.findIndex((n, k) => n !== (y[k] ?? 0));
  return i >= 0 && x[i] > (y[i] ?? 0);
}
/** Экраны ставим, только если нативная часть та же и этот пакет ещё не падал. Иначе хватит APK. */
async function lightOf(g: GitHub): Promise<Screens | null> {
  if (!phone.native || !g.assets.some((x) => x.name === 'update.json')) return null;
  try {
    const s: Screens = JSON.parse(await phone.release());
    return s.native === phone.native && s.build > build && s.build !== bad ? s : null;
  } catch (e) {
    note(`screens ${(e as Error).message}`);
    return null;
  }
}

export async function checkUpdate() {
  if (['check', 'load', 'ready'].includes(state.get().stage)) return;
  state.set({ stage: 'check' });
  try {
    const g: GitHub = JSON.parse(await phone.latest());
    const apk = g.assets.find((x) => x.name.endsWith('.apk'));
    if (!apk || !newer(g.tag_name, version)) return state.set({ stage: 'last', release: null });
    const news = (g.body ?? '').split('\n').flatMap((x) => /^\s*[-*] +(.+)/.exec(x)?.[1].replace(/\*\*|`/g, '').trim() ?? []);
    const release: Release = {
      version: g.tag_name.replace(/^v/, ''), news,
      apk: { name: apk.name, size: apk.size, sha256: apk.digest?.replace(/^sha256:/, '') ?? '' },
      light: await lightOf(g),
    };
    state.set({ release, stage: 'out' });
  } catch (e) {
    note(`update ${(e as Error).message}`);
    // 404: выпусков ещё нет или репозиторий закрыт
    state.set({ stage: /http 404/.test((e as Error).message) ? 'none' : 'offline' });
  }
}

export async function loadUpdate() {
  const { release } = state.get();
  if (!release) return;
  const f = fileOf(release);
  state.set({ stage: 'load', got: 0, broken: false });
  const sub = phone.addListener('loaded', ({ got }) => state.set({ got }));
  try {
    await phone.load(f.kind, f.name, f.size, f.sha256);
    state.set({ stage: 'ready' });
  } catch (e) {
    note(`download ${(e as Error).message}`);
    state.set({ stage: 'out', broken: !stopped });
  } finally {
    stopped = false;
    sub.remove();
  }
}
let stopped = false;
export function stopUpdate() {
  stopped = true;
  phone.stopLoad();
}

/** false: сейчас нельзя, колесо крутится или идёт запись. */
export async function installUpdate(): Promise<boolean> {
  const { release } = state.get();
  if (!release || busy() || riding()) return false;
  const f = fileOf(release);
  try {
    if (f.kind === 'apk') await phone.install(f.name);
    else {
      await phone.useScreens(f.name, release.light!.build, release.light!.native);
      phone.write(VERSION_KEY, release.version);
      await phone.restart();
    }
  } catch (e) {
    note(`install ${(e as Error).message}`);
    state.set({ stage: 'out', broken: true });
  }
  return true;
}
