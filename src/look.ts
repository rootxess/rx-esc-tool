import { Uniwind } from 'uniwind';
import { prefs } from './prefs';
import { C } from './ui/colors';

/** Чёрный для AMOLED: темнее фон и карточки, остальное общее. */
const BLACK = { bg: '#000000', surface: '#111113', bar: '#1c1c1f', fill: '#222225' };
const GRAPHITE = { bg: C.bg, surface: C.surface, bar: C.bar, fill: C.fill };

export function applyBackground() {
  const x = prefs.get().black ? BLACK : GRAPHITE;
  Object.assign(C, x);
  Uniwind.updateCSSVariables('dark', {
    '--background': x.bg, '--surface': x.surface, '--surface-secondary': x.bar, '--surface-tertiary': x.fill,
    '--overlay': x.surface, '--default': x.fill,
  });
}
