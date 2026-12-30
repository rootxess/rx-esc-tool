import '../global.css';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { HeroUINativeProvider } from 'heroui-native/provider';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Uniwind } from 'uniwind';
import { applyBackground } from '../look';
import { phone } from '../phone';
import { useLook } from '../prefs';
import { init } from '../session';
import { checkUpdate } from '../update';
import { C } from '../ui/colors';
import { Toast } from '../ui/parts';
import { Sheets } from '../ui/sheets';

void SplashScreen.preventAutoHideAsync();
Uniwind.setTheme('dark');
applyBackground();
/** Столько приложение должно проработать, чтобы новые экраны считались исправными. */
const PROVEN_MS = 5000;

export default function Layout() {
  useLook();
  useEffect(() => {
    SplashScreen.hide();
    void init();
    void checkUpdate();
    const proven = setTimeout(() => void phone.confirm(), PROVEN_MS);
    // Доступ могли выдать или отнять в настройках Android
    const s = AppState.addEventListener('change', (a) => a === 'active' && void init());
    return () => {
      clearTimeout(proven);
      s.remove();
    };
  }, []);
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: C.bg }}>
      <HeroUINativeProvider>
        <StatusBar style="light" />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.bg } }} />
        <Sheets />
        <Toast />
      </HeroUINativeProvider>
    </GestureHandlerRootView>
  );
}
