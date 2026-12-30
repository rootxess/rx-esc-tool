import { useIsFocused, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { useLook } from '../prefs';
import { phone } from '../phone';
import { useSession, watchAll } from '../session';
import { Awake } from '../ui/awake';
import { Dash } from '../ui/dash';

export default function DashScreen() {
  useLook();
  const focused = useIsFocused();
  const joined = useSession((s) => s.phase === 'ready' || s.phase === 'lost');
  const router = useRouter();
  useEffect(() => {
    if (!focused) return;
    watchAll(true);
    void phone.orient('free');
    return () => {
      watchAll(false);
      void phone.orient('upright');
    };
  }, [focused]);
  useEffect(() => {
    if (!joined) router.dismissTo('/');
  }, [joined]);
  return joined ? <><Awake /><Dash /></> : null;
}
