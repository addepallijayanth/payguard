import { useCallback, useSyncExternalStore } from 'react';

interface Ticker {
  now: number;
  listeners: Set<() => void>;
  timer: ReturnType<typeof setInterval> | null;
}

const tickers = new Map<number, Ticker>();

function getTicker(intervalMs: number): Ticker {
  let ticker = tickers.get(intervalMs);
  if (!ticker) {
    ticker = { now: Date.now(), listeners: new Set(), timer: null };
    tickers.set(intervalMs, ticker);
  }
  return ticker;
}

/**
 * Current time that re-renders the component every `intervalMs`. All components using the same
 * interval share one timer (SLA countdowns, relative timestamps, TPS windows).
 */
export function useNow(intervalMs = 1_000): number {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const ticker = getTicker(intervalMs);
      ticker.listeners.add(onChange);
      if (!ticker.timer) {
        ticker.now = Date.now();
        ticker.timer = setInterval(() => {
          ticker.now = Date.now();
          for (const listener of ticker.listeners) listener();
        }, intervalMs);
      }
      return () => {
        ticker.listeners.delete(onChange);
        if (ticker.listeners.size === 0 && ticker.timer) {
          clearInterval(ticker.timer);
          ticker.timer = null;
        }
      };
    },
    [intervalMs],
  );
  const getSnapshot = useCallback(() => getTicker(intervalMs).now, [intervalMs]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
