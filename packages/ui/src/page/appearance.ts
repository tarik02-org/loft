import { useSyncExternalStore } from "react";

import { CALM, DARK } from "#/page/wornMarks.ts";

// How the page is worn now, which it says on itself: styles go by the same.

const page = () => document.documentElement;
const isDark = () => page().hasAttribute(DARK);
/** Whether nothing is to move that need not. */
export const isCalm = () => page().hasAttribute(CALM);

const onAttributes = (names: Array<string>) => (listener: () => void) => {
  const observer = new MutationObserver(listener);
  observer.observe(page(), { attributeFilter: names });
  return () => {
    observer.disconnect();
  };
};

/** Tells of each change, until what it answers is called. */
export const onAppearance = onAttributes([DARK, CALM]);
/** The same of its colors and fonts, which a theme puts on it as styles. */
export const onLook = onAttributes([DARK, "style"]);

export const useCalm = (): boolean => useSyncExternalStore(onAppearance, isCalm, () => false);
export const useMode = (): "light" | "dark" => useSyncExternalStore(onAppearance, () => (isDark() ? "dark" : "light"));
