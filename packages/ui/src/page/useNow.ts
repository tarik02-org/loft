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

// A second tick of the page can be almost a second late for a deadline. Wake once at the nearest change.
const countdowns = new Map<() => void, { readonly deadline: number; next: number }>();
let alarm: number | undefined;

const nextChange = (deadline: number, now: number) => deadline - (Math.ceil((deadline - now) / SECOND) - 1) * SECOND;

function schedule() {
  window.clearTimeout(alarm);
  let earliest = Infinity;
  for (const { next } of countdowns.values()) {
    earliest = Math.min(earliest, next);
  }
  if (earliest !== Infinity) {
    alarm = window.setTimeout(advanceCountdowns, Math.max(0, earliest - Date.now()));
  }
}

function advanceCountdowns() {
  const now = Date.now();
  for (const [tell, countdown] of countdowns) {
    if (countdown.next > now) {
      continue;
    }
    if (countdown.deadline <= now) {
      countdowns.delete(tell);
    } else {
      countdown.next = nextChange(countdown.deadline, now);
    }
    tell();
  }
  schedule();
}

function countUntil(deadline: number | undefined, tell: () => void) {
  const now = Date.now();
  if (deadline === undefined || deadline <= now) {
    return () => undefined;
  }
  countdowns.set(tell, { deadline, next: nextChange(deadline, now) });
  schedule();
  return () => {
    countdowns.delete(tell);
    schedule();
  };
}

/** Seconds left until this time in milliseconds since the epoch. Zero if past or cancelled. */
export function useCountdown(deadline: number | undefined): number {
  const snapshot = () => (deadline === undefined ? 0 : Math.max(0, Math.ceil((deadline - Date.now()) / SECOND)));
  return useSyncExternalStore((tell) => countUntil(deadline, tell), snapshot, snapshot);
}
