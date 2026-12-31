import type { ShellComputer } from "@loft/domain/Shell";
import { useEffect } from "react";
import { createStore, useStore } from "zustand";

import { host } from "#/host/here.ts";

const known = createStore<{ readonly now: ShellComputer | null }>(() => ({ now: null }));
/** The shell tells the page once, however many want to know. */
let heeding = 0;
let stop: (() => void) | undefined;
const heed = () => {
  heeding += 1;
  if (heeding === 1) {
    stop = host.computer?.heed((now) => {
      known.setState({ now });
    });
  }
  return () => {
    heeding -= 1;
    if (heeding === 0) {
      stop?.();
    }
  };
};

/** The computer that the desktop app runs on; nothing in a browser, or where agents cannot work on it. */
export function useThisComputer(): ShellComputer | null {
  useEffect(heed, []);
  return useStore(known, ({ now }) => now);
}
