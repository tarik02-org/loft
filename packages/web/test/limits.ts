import { vi } from "vite-plus/test";

/**
 * Has nothing end because it took long, until what this answers is called: a slow computer may be over a limit before a
 * test has looked. The app waits for 100 ms for the next page, and its router for what is left of a second.
 */
export const holdLimits = (): (() => void) => {
  const [later, clear] = [window.setTimeout.bind(window), window.clearTimeout.bind(window)];
  const held = new Map<number, () => void>();
  let last = 0;
  vi.stubGlobal("setTimeout", (run: () => void, after = 0) => {
    if (after < 100 || after > 1000) {
      return later(run, after);
    }
    last -= 1;
    held.set(last, run);
    return last;
  });
  vi.stubGlobal("clearTimeout", (id: number | undefined) => {
    if (id === undefined || !held.delete(id)) {
      clear(id);
    }
  });
  return () => {
    vi.unstubAllGlobals();
    for (const run of held.values()) {
      run();
    }
    held.clear();
  };
};
