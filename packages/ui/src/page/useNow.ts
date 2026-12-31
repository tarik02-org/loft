import { useSyncExternalStore } from "react";

const MINUTE = 60_000;
const listeners = new Set<() => void>();
let timer: number | undefined;

/** One timer for all: each message has a time, and a conversation has many. */
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  timer ??= window.setInterval(() => {
    for (const tell of listeners) {
      tell();
    }
  }, MINUTE / 2);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.clearInterval(timer);
      timer = undefined;
    }
  };
};

const minute = () => Math.floor(Date.now() / MINUTE) * MINUTE;
const today = () => new Date().setHours(0, 0, 0, 0);

/** The time, to the minute. */
export const useNow = (): number => useSyncExternalStore(subscribe, minute, minute);

/** When this day has begun. */
export const useToday = (): number => useSyncExternalStore(subscribe, today, today);
