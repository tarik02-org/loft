import { useSyncExternalStore } from "react";

const MINUTE = 60_000;
const SECOND = 1000;

/** One timer per cadence, however many messages or countdowns are on screen. */
function ticker(period: number) {
  const listeners = new Set<() => void>();
  let timer: number | undefined;

  return (listener: () => void) => {
    listeners.add(listener);
    timer ??= window.setInterval(() => {
      for (const tell of listeners) {
        tell();
      }
    }, period);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) {
        window.clearInterval(timer);
        timer = undefined;
      }
    };
  };
}

const subscribe = ticker(MINUTE / 2);
const everySecond = ticker(SECOND);
const inactive = () => () => {};

const minute = () => Math.floor(Date.now() / MINUTE) * MINUTE;
const today = () => new Date().setHours(0, 0, 0, 0);

/** The time, to the minute. */
export const useNow = (): number => useSyncExternalStore(subscribe, minute, minute);

/** When this day has begun. */
export const useToday = (): number => useSyncExternalStore(subscribe, today, today);

/** Seconds until a deadline, or zero when no countdown is running. */
export function useSecondsLeft(deadline: number | null): number {
  const left = () => (deadline === null ? 0 : Math.max(0, Math.ceil((deadline - Date.now()) / SECOND)));
  return useSyncExternalStore(deadline === null ? inactive : everySecond, left, left);
}
