import { store } from './phone';
import type { Wheel } from './ride';

export type Lang = 'ru' | 'en';
export type ReadingKey = 'volt' | 'battery' | 'motor' | 'duty' | 'mos' | 'mot' | 'top' | 'use' | 'dist' | 'time' | 'charge';
/** Для скорости: пары полюсов, передача, диаметр колеса в мм. */
export type { Wheel };
export type WheelKey = keyof Wheel;

const isRu = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('ru');

export const prefs = store(
  {
    lang: (isRu ? 'ru' : 'en') as Lang,
    /** Названия параметров при русском приложении. */
    terms: 'ru' as Lang,
    black: false,
    miles: false,
    auto: true,
    awake: true,
    buzz: true,
    last: null as { id: string; name: string } | null,
    /** Имена по адресу Bluetooth или серийному номеру и номеру на CAN. */
    names: {} as Record<string, Record<number, string>>,
    wheels: {} as Record<string, Wheel>,
    tiles: ['mos', 'mot', 'volt', 'battery'] as ReadingKey[],
    show: { power: true, duty: true, trip: true, tiles: 4 },
  },
  'prefs',
);

/** Язык, фон и единицы. Зовёт каждый экран: словарь и цвета общие, без подписки экран не перерисуется. */
export const useLook = () => prefs.use((s) => `${s.lang} ${s.terms} ${s.black} ${s.miles}`);
