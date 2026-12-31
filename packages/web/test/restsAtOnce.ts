import { RESTS } from "#/components/projects/keepPlaces.ts";
import { vi } from "vite-plus/test";

/** Has projects go where they belong without the rest before it, so that a short look tells whether one goes. */
export function restsAtOnce() {
  const wait = window.setTimeout.bind(window);
  vi.stubGlobal("setTimeout", (run: TimerHandler, time?: number, ...more: ReadonlyArray<unknown>) =>
    wait(run, time === RESTS ? 0 : time, ...more),
  );
}
