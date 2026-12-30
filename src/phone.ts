import { requireNativeModule, type NativeModule } from 'expo';
import { useSyncExternalStore } from 'react';

/** Свой модуль на Kotlin: файлы, поворот, «Поделиться», обновление. */
declare class EscApp extends NativeModule<{ loaded(e: { got: number }): void }> {
  /** Отпечаток нативной части. Пустой в сборках без выпуска. */
  native: string;
  read(key: string): string | null;
  write(key: string, text: string): void;
  orient(mode: 'upright' | 'free' | 'wide'): Promise<void>;
  copy(text: string): void;
  share(name: string, text: string): Promise<void>;
  screens(): { running: number; bad: number; apk: number };
  confirm(): Promise<void>;
  /** Последний выпуск на GitHub и подписанное описание новых экранов, если оно в нём есть. */
  latest(): Promise<string>;
  release(): Promise<string>;
  load(kind: 'apk' | 'screens', name: string, size: number, sha256: string): Promise<void>;
  stopLoad(): void;
  useScreens(name: string, build: number, native: string): Promise<void>;
  restart(): Promise<void>;
  install(name: string): Promise<void>;
}
export const phone = requireNativeModule<EscApp>('EscApp');

export type Store<T> = { get(): T; set(patch: Partial<T>): void; use<R>(pick: (s: T) => R): R };

/** Состояние для экранов. С ключом ещё и лежит на диске: запись синхронная, поэтому переживает выключение. */
export function store<T extends object>(initial: T, key?: string): Store<T> {
  let now = initial;
  if (key) {
    try {
      now = { ...initial, ...JSON.parse(phone.read(key) ?? '{}') };
    } catch {
      // Испорченный файл не должен запирать приложение
    }
  }
  const listeners = new Set<() => void>();
  const subscribe = (f: () => void) => (listeners.add(f), () => void listeners.delete(f));
  return {
    get: () => now,
    set(patch) {
      now = { ...now, ...patch };
      if (key) phone.write(key, JSON.stringify(now));
      listeners.forEach((f) => f());
    },
    use: (pick) => useSyncExternalStore(subscribe, () => pick(now)),
  };
}
