import * as Effect from "effect/Effect";
import { nativeTheme } from "electron";
import type { BrowserWindow, BrowserWindowConstructorOptions } from "electron";

import { during } from "./running.ts";

/** As high as a strip of tabs in the app, which gets no lower than this. */
const HEIGHT = 36;
/** Of the three buttons of a Mac. */
const LIGHTS = 14;

/** Only the signs have a color: what is under them is of the page. */
const buttons = () => ({
  height: HEIGHT,
  color: "#00000000",
  symbolColor: nativeTheme.shouldUseDarkColors ? "#d8dede" : "#2b3333",
});

/** A window that the page fills to its edges, with the buttons of the system over it. */
export const withoutFrame = (): BrowserWindowConstructorOptions => ({
  titleBarStyle: "hidden",
  titleBarOverlay: process.platform === "darwin" ? { height: HEIGHT } : buttons(),
  // As far from the side as from the top. The page begins as far after them again.
  trafficLightPosition: { x: (HEIGHT - LIGHTS) / 2, y: (HEIGHT - LIGHTS) / 2 },
});

/** Has the buttons go by the mode that is on, until the scope closes. A Mac does so by itself. */
export const followMode = (window: BrowserWindow) => {
  const wear = () => {
    window.setTitleBarOverlay(buttons());
  };
  return process.platform === "darwin"
    ? Effect.void
    : during(
        () => nativeTheme.on("updated", wear),
        () => nativeTheme.off("updated", wear),
      );
};
