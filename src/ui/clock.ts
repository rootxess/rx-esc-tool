import { useEffect, useState } from 'react';

/** Раз в секунду: возраст чисел и отсчёт до поиска. */
export function useNow(on = true) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, [on]);
  return now;
}

/** После такой паузы числа считаем старыми. */
export const STALE_MS = 2000;
