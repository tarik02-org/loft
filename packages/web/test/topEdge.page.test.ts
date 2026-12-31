import { placeOnPage } from "./page.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { ThemeId, USUAL } from "@loft/domain/Theme";
import type { Appearance, Chosen } from "@loft/domain/Theme";
import * as Effect from "effect/Effect";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

// What an iPhone has to color the bar with its clock by: since iOS 26 something fixed that comes to the top of the page,
// and before that `theme-color`.

// As the theme "Graphite" is: the ground of the page, and that of the sidebar.
const [LIGHT, DARK] = ["oklch(98.5% 0.002 260)", "oklch(17% 0.004 260)"];
const [LIGHT_BAR, DARK_BAR] = ["oklch(97.1% 0.002 260)", "oklch(14.5% 0.004 260)"];
const GRAPHITE = ThemeId.make("graphite");

let isDark = false;
let listeners: Array<() => void> = [];
/** What the system wants, which it says anew each time it is asked. */
class SystemQuery extends EventTarget implements MediaQueryList {
  readonly media: string;
  readonly onchange = null;
  constructor(media: string) {
    super();
    this.media = media;
    listeners.push(() => this.dispatchEvent(new Event("change")));
  }
  get matches() {
    return this.media.includes("dark") && isDark;
  }
  addListener() {}
  removeListener() {}
}
/** The system goes dark, or light again. */
const turn = (toDark: boolean) => {
  isDark = toDark;
  for (const listener of listeners) {
    listener();
  }
};
const meta = document.createElement("meta");
meta.name = "theme-color";
document.head.append(meta);
placeOnPage();

/** What is written in `var(…)`, as this page works nothing out. */
const meant = (color: string) =>
  color.replace(/^var\((.+)\)$/, (_all, name: string) => document.documentElement.style.getPropertyValue(name));
/** All that is fixed at the top edge now, by its color. */
const strips = () =>
  [...document.body.querySelectorAll<HTMLElement>("div")]
    .filter(({ style }) => style.position === "fixed" && style.top === "0px")
    .map(({ style }) => meant(style.backgroundColor));
const goesAway = () =>
  Effect.runPromise(Effect.sync(strips).pipe(waitUntil("nothing at the top", (all) => all.length === 0)));

/** As the page begins: with what was kept, before the app is there. */
const begin = async () => {
  vi.resetModules();
  await import("../page/dress.ts");
  return import("../src/appearance/wear.ts");
};
const of = (mode: Chosen["mode"]): Appearance => ({
  revision: 1,
  themes: [],
  chosen: { ...USUAL, mode, light: GRAPHITE, dark: GRAPHITE },
});

beforeEach(() => {
  isDark = false;
  listeners = [];
  localStorage.clear();
  vi.spyOn(window, "matchMedia").mockImplementation((query) => new SystemQuery(query));
});
afterEach(async () => {
  await goesAway();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("tells of the dark as the server says so at the first start, over a page that began light", async () => {
  const { wear } = await begin();
  expect(meta.content).toBe("oklch(90.5% 0.007 196)");
  expect(strips()).toEqual([]);
  wear(of("dark"));
  expect(strips()).toEqual([DARK]);
  expect(meta.content).toBe(DARK_BAR);
  await goesAway();
});

it("begins with what is kept, and tells of that once", async () => {
  const { wear, keepWorn } = await begin();
  wear(of("dark"));
  keepWorn();
  await goesAway();
  meta.content = "";
  const next = await begin();
  expect(getComputedStyle(document.documentElement).getPropertyValue("color-scheme")).toBe("dark");
  expect(meta.content).toBe(DARK_BAR);
  next.wear(of("dark"));
  expect(strips()).toEqual([DARK]);
  await goesAway();
  next.wear(of("dark"));
  expect(strips()).toEqual([]);
});

it("tells of each change of the mode, by a person or by the system, and has one at a time", async () => {
  const { wear } = await begin();
  wear(of("dark"));
  wear(of("light"));
  expect(strips()).toEqual([LIGHT]);
  expect(meta.content).toBe(LIGHT_BAR);
  await goesAway();
  wear(of("system"));
  expect(strips()).toEqual([]);
  turn(true);
  expect(strips()).toEqual([DARK]);
  expect(meta.content).toBe(DARK_BAR);
  await goesAway();
  turn(false);
  expect(getComputedStyle(document.documentElement).getPropertyValue("color-scheme")).toBe("light");
  expect(strips()).toEqual([LIGHT]);
  expect(meta.content).toBe(LIGHT_BAR);
});

it("puts nothing over the page where the browser goes by the color alone", async () => {
  vi.stubGlobal("CSS", { supports: (property: string) => property !== "-webkit-touch-callout" });
  const { wear } = await begin();
  wear(of("dark"));
  expect(strips()).toEqual([]);
  expect(meta.content).toBe(DARK_BAR);
});
