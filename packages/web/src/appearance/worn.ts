import type { Chosen, Mode } from "@loft/domain/Theme";
import { endOfButtons } from "@loft/ui/titleBar";
import { CALM, CLOSES_LEFT, CLOSES_ON_ICON, DARK } from "@loft/ui/wornMarks";
import { detectPlatform } from "@tanstack/react-hotkeys";

// How the page is dressed. `page/dress.ts` has this too, before anything of the app is there: nothing else comes with it.

/** Where the browser has what was worn last. */
export const KEPT_AS = "loft/appearance";

export type Properties = Readonly<Record<string, string>>;

/** What the page has on. */
export interface Worn extends Pick<Chosen, "mode" | "motion" | "closeButtons" | "closeOnIcon"> {
  readonly light: Properties;
  readonly dark: Properties;
  /** Those of the app that it needs at once. */
  readonly fonts: ReadonlyArray<string>;
}

export const darkWanted = window.matchMedia("(prefers-color-scheme: dark)");
export const calmWanted = window.matchMedia("(prefers-reduced-motion: reduce)");

/** The mode that is shown with one that is chosen. */
const modeShown = (mode: Chosen["mode"]): Mode => (mode === "system" ? (darkWanted.matches ? "dark" : "light") : mode);

/** Whether things are closed on the left. As the system has it is as the window beside them has it, if that can be seen. */
export const closesLeft = (chosen: Chosen["closeButtons"]): boolean =>
  chosen === "system"
    ? (endOfButtons() ?? (detectPlatform(navigator.userAgent) === "mac" ? "start" : "end")) === "start"
    : chosen === "left";

/** Puts it on, but for the title bar, whose color the style sheet may have to say. Answers with what is on now. */
export function putOn({ mode, motion, closeButtons, closeOnIcon, light, dark }: Omit<Worn, "fonts">): {
  readonly mode: Mode;
  readonly properties: Properties;
} {
  const page = document.documentElement;
  const shown = modeShown(mode);
  const properties = { light, dark }[shown];
  page.style.colorScheme = shown;
  page.toggleAttribute(DARK, shown === "dark");
  page.toggleAttribute(CALM, motion === "off" || (motion === "system" && calmWanted.matches));
  const isLeft = closesLeft(closeButtons);
  page.toggleAttribute(CLOSES_LEFT, isLeft);
  page.toggleAttribute(CLOSES_ON_ICON, isLeft && closeOnIcon);
  for (const name of Array.from(page.style)) {
    if (name.startsWith("--") && properties[name] === undefined) {
      page.style.removeProperty(name);
    }
  }
  // A value goes in as a value, and can be nothing else.
  for (const [name, value] of Object.entries(properties)) {
    if (page.style.getPropertyValue(name) !== value) {
      page.style.setProperty(name, value);
    }
  }
  return { mode: shown, properties };
}

/** The title bar of an installed app, and what phones have around the page. */
export const colorTitleBar = (color: string) => {
  document.querySelector("meta[name=theme-color]")?.setAttribute("content", color);
};
