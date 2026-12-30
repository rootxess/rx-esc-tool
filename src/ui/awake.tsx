import { useKeepAwake } from 'expo-keep-awake';
import { prefs } from '../prefs';

const On = () => {
  useKeepAwake();
  return null;
};
/** «Данные» и «Приборы» не дают экрану погаснуть, если человек это не выключил. */
export const Awake = () => (prefs.use((s) => s.awake) ? <On /> : null);
