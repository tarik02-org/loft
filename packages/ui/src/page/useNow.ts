import { useSyncExternalStore } from "react";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

function makeTicker(milliseconds: number) {
  const listeners = new Set<() => void>();
  let timer: number | undefined;
  let now: number | undefined;

  const tick = () => {
    now = Date.now();
    for (const tell of listeners) {
      tell();
    }
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    if (timer === undefined) {
      now = Date.now();
      timer = window.setInterval(tick, milliseconds);
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) {
        window.clearInterval(timer);
        timer = undefined;
        now = undefined;
      }
    };
  };

  return { subscribe, snapshot: () => now ?? Math.floor(Date.now() / milliseconds) * milliseconds };
}

const seconds = makeTicker(SECOND);
const minutes = makeTicker(MINUTE / 2);
const minute = () => Math.floor(Date.now() / MINUTE) * MINUTE;
const today = () => new Date().setHours(0, 0, 0, 0);

/** The time at the last tick, shared by live counters. */
export const useNowSecond = (): number => useSyncExternalStore(seconds.subscribe, seconds.snapshot, seconds.snapshot);

/** The time, to the minute. */
export const useNow = (): number => useSyncExternalStore(minutes.subscribe, minute, minute);

/** When this day has begun. */
export const useToday = (): number => useSyncExternalStore(minutes.subscribe, today, today);
