import { useSyncExternalStore } from "react";

import { CALM, DARK } from "#/page/wornMarks.ts";

// How the page is worn now, which it says on itself: styles go by the same.

const page = () => document.documentElement;
const isDark = () => page().hasAttribute(DARK);
/** Whether nothing is to move that need not. */
export const isCalm = () => page().hasAttribute(CALM);

/** Tells of each change, until what it answers is called. */
export function onAppearance(listener: () => void): () => void {
  const observer = new MutationObserver(listener);
  observer.observe(page(), { attributeFilter: [DARK, CALM] });
  return () => {
    observer.disconnect();
  };
}

export const useCalm = (): boolean => useSyncExternalStore(onAppearance, isCalm, () => false);
export const useMode = (): "light" | "dark" => useSyncExternalStore(onAppearance, () => (isDark() ? "dark" : "light"));
