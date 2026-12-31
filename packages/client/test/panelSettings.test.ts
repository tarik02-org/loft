import type { TabKind } from "@loft/plugin/client/Tab";
import { expect, it } from "vite-plus/test";

import { USUAL_PANELS, comesUp, kindAs, withPanel } from "#/tabs/panelSettings.ts";
import { CONVERSATION } from "#/tabs/placement.ts";

const kind = (name: string, more: Partial<TabKind> = {}): TabKind => ({
  name,
  area: "side",
  isLookedAt: false,
  isMaximized: false,
  isOffered: true,
  ...more,
});
const BROWSER = kind("aperture/browser");
const CHANGES = kind("changes", { area: "main", isMaximized: true });
const THREAD = kind(CONVERSATION, { area: "main" });

it("opens a kind as it says itself, until the person says something else", () => {
  expect(kindAs(CHANGES, USUAL_PANELS)).toEqual(CHANGES);
  const panels = withPanel(USUAL_PANELS, CHANGES, { area: "side", isMaximized: false });
  expect(kindAs(CHANGES, panels)).toMatchObject({ area: "side", isMaximized: false });
  expect(kindAs(BROWSER, panels)).toEqual(BROWSER);
});

it("leaves threads in the middle, whatever is said", () => {
  expect(kindAs(THREAD, { kinds: { [CONVERSATION]: { area: "bottom", isMaximized: true } } })).toMatchObject({
    area: "main",
    isMaximized: true,
  });
});

it("lets nothing open by itself while the switch for all is off, and remembers what each had", () => {
  const panels = withPanel(USUAL_PANELS, BROWSER, { comesUp: "front" });
  expect(comesUp(BROWSER, USUAL_PANELS)).toBe("behind");
  expect(comesUp(BROWSER, panels)).toBe("front");
  expect(comesUp(BROWSER, { ...panels, isQuiet: true })).toBe("off");
  expect(comesUp(BROWSER, { ...panels, isQuiet: false })).toBe("front");
});

it("keeps only what is otherwise than usual, one thing beside the other", () => {
  const one = withPanel(USUAL_PANELS, BROWSER, { area: "main" });
  const two = withPanel(one, BROWSER, { isMaximized: true });
  expect(two.kinds).toEqual({ [BROWSER.name]: { area: "main", isMaximized: true } });
  expect(withPanel(two, BROWSER, { area: "side" }).kinds).toEqual({ [BROWSER.name]: { isMaximized: true } });
  expect(withPanel(two, BROWSER, undefined).kinds).toEqual({});
});
