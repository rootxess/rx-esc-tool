import { useIsFocused, useRouter } from 'expo-router';
import { View } from 'react-native';
import { t } from '../../i18n';
import { useLook } from '../../prefs';
import { useSession } from '../../session';
import { Awake } from '../../ui/awake';
import { Text } from '../../ui/kit';
import { LiveView } from '../../ui/live';
import { Main } from '../../ui/parts';
import { Screen } from '../../ui/screen';

export default function LiveScreen() {
  useLook();
  const joined = useSession((s) => s.phase === 'ready' || s.phase === 'lost');
  const focused = useIsFocused();
  const router = useRouter();
  if (!joined)
    return (
      <Screen title={t.data}>
        <Text className="font-semibold text-xl">{t.connectFirst}</Text>
        <Text className="text-sm text-muted mt-1">{t.connectFirstNote}</Text>
        <View className="mt-5"><Main onPress={() => router.navigate('/')}>{t.start}</Main></View>
      </Screen>
    );
  return focused ? <><Awake /><LiveView /></> : null;
}
