import { Tabs } from 'expo-router/js-tabs';
import { t } from '../../i18n';
import { useLook } from '../../prefs';
import { C } from '../../ui/colors';
import { Island, type IslandOptions } from '../../ui/island';
import { useDraftCount } from '../../ui/screen';

const tab = (title: string, icon: IslandOptions['icon']): IslandOptions => ({ title, icon });

export default function Layout() {
  useLook();
  const drafted = useDraftCount();
  const tuning: IslandOptions = { ...tab(t.tuning, 'sliders'), badge: drafted, badgeName: t.notWritten(drafted) };
  return (
    <Tabs screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: C.bg } }} tabBar={(p) => <Island {...p} />}>
      <Tabs.Screen name="index" options={tab(t.controller, 'bluetooth')} />
      <Tabs.Screen name="live" options={tab(t.live, 'gauge')} />
      <Tabs.Screen name="settings" options={tuning} />
      <Tabs.Screen name="copies" options={tab(t.copies, 'copy')} />
    </Tabs>
  );
}
