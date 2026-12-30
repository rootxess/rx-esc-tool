import { useRouter } from 'expo-router';
import { t } from '../../i18n';
import { useLook } from '../../prefs';
import { useSession } from '../../session';
import { nameOf } from '../../tune';
import { useUpdate } from '../../update';
import { Home } from '../../ui/home';
import { IconButton } from '../../ui/parts';
import { Screen } from '../../ui/screen';
import { Search } from '../../ui/search';

export default function Controller() {
  useLook();
  const joined = useSession((s) => s.phase === 'ready' || s.phase === 'lost');
  const active = useSession((s) => s.active);
  const out = useUpdate().stage === 'out';
  const router = useRouter();
  const gear = <IconButton icon="settings" size={24} name={out ? `${t.app}, ${t.update}` : t.app} dot={out} onPress={() => router.push('/app')} />;
  return <Screen bar title={joined ? nameOf(active) : t.controller} right={gear}>{joined ? <Home /> : <Search />}</Screen>;
}
