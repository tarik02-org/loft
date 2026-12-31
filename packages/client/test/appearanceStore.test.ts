import { builtIn } from "#/appearance/builtInThemes.ts";
import { OwnThemeId, ThemeId, USUAL } from "@loft/domain/Theme";
import type { Appearance, Theme } from "@loft/domain/Theme";
import * as Effect from "effect/Effect";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { freeName, makeAppearanceStore } from "#/appearance/store.ts";
import type { NamedTheme } from "#/appearance/themes.ts";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const { look } = builtIn("loft");
const LOFT: NamedTheme = { id: ThemeId.make("loft"), name: "Loft", base: "loft", look, isBuiltIn: true };
const MINE: Theme = { id: OwnThemeId.make(crypto.randomUUID()), name: "Mine", base: "loft", look };
const sized = (size: number) => ({ ...look, size });

/** A server that has what it was sent, and takes as long as it is told to. */
const setUp = (themes: ReadonlyArray<Theme> = []) => {
  const state = { takes: 0, isAway: false, saves: 0, lasts: 0 };
  let has: Appearance = { revision: 1, themes, chosen: USUAL };
  const worn: Array<Appearance> = [];
  const answer = (change: () => Partial<Appearance>) =>
    Effect.suspend(() => {
      if (state.isAway) {
        return Effect.fail({ _tag: "Away" });
      }
      has = { ...has, ...change(), revision: has.revision + 1 };
      return Effect.delay(Effect.succeed(has), state.takes);
    });
  const store = makeAppearanceStore(
    {
      change: ({ save, chosen = has.chosen, remove }, isLast) =>
        answer(() => {
          state.saves += 1;
          state.lasts += isLast ? 1 : 0;
          const known = [...has.themes.filter(({ id }) => !save.some((theme) => theme.id === id)), ...save];
          const isThere = (id: string) => id.length < 10 || known.some((theme) => theme.id === id);
          return {
            themes: known.filter(({ id }) => !remove.includes(id)),
            chosen: {
              ...chosen,
              light: isThere(chosen.light) ? chosen.light : has.chosen.light,
              dark: isThere(chosen.dark) ? chosen.dark : has.chosen.dark,
            },
          };
        }),
    },
    (now) => {
      worn.push(now);
    },
  );
  store.hear(has);
  return {
    store,
    state,
    worn,
    has: () => has,
    /** Somebody changes it elsewhere. */
    change: (part: Partial<Appearance>) => {
      has = { ...has, ...part, revision: has.revision + 1 };
      return has;
    },
    size: () => store.current()?.themes[0]?.look.size,
  };
};
const mine = (theme: Theme): NamedTheme => ({ ...theme, isBuiltIn: false });

it("wears each step at once, and saves the last one when it is quiet", async () => {
  const { store, state, worn, has } = setUp([MINE]);
  for (const size of [16, 17, 18]) {
    store.change(mine(MINE), sized(size));
  }
  expect(worn.slice(-3).map(({ themes }) => themes[0]?.look.size)).toEqual([16, 17, 18]);
  expect(state.saves).toBe(0);
  await vi.advanceTimersByTimeAsync(1000);
  expect(state.saves).toBe(1);
  expect(has().themes[0]?.look.size).toBe(18);
});

it("does not jump back while the server is slow, or says what it had before", async () => {
  const { store, state, has, size } = setUp([MINE]);
  const old = has();
  state.takes = 3000;
  store.change(mine(MINE), sized(16));
  await vi.advanceTimersByTimeAsync(1000);
  store.hear(old);
  expect(size()).toBe(16);
  store.change(mine(MINE), sized(18));
  await vi.advanceTimersByTimeAsync(2600);
  // The answer to the first one is here by now.
  expect(size()).toBe(18);
  await vi.advanceTimersByTimeAsync(10_000);
  store.hear(old);
  expect(size()).toBe(18);
  expect(has().themes[0]?.look.size).toBe(18);
});

it("tries again until the server is back, and says so meanwhile", async () => {
  const { store, state, has, size } = setUp([MINE]);
  state.isAway = true;
  store.change(mine(MINE), sized(19));
  await vi.advanceTimersByTimeAsync(1000);
  expect(store.isBehind()).toBe(true);
  expect(size()).toBe(19);
  state.isAway = false;
  await vi.advanceTimersByTimeAsync(5000);
  expect(store.isBehind()).toBe(false);
  expect(has().themes[0]?.look.size).toBe(19);
});

it("makes a copy of a theme that everybody has when it is changed, once, and puts that on", async () => {
  const { store, has } = setUp();
  store.change(LOFT, sized(17));
  const [copy] = store.current()?.themes ?? [];
  expect(copy).toMatchObject({ name: "Loft, changed", base: "loft", look: { size: 17 } });
  expect(store.current()?.chosen).toMatchObject({ light: copy?.id, dark: copy?.id });
  store.change(mine(copy ?? MINE), sized(18));
  await vi.advanceTimersByTimeAsync(2000);
  expect(has().themes.map((theme) => theme.look.size)).toEqual([18]);
  expect(has().chosen.dark).toBe(copy?.id);
});

it("sends all that is unsaved in one request as the page goes, with what is on and what was removed", () => {
  const { store, state, has } = setUp([MINE]);
  store.flush();
  expect(state.saves).toBe(0);
  store.remove(MINE.id);
  store.change(LOFT, sized(17));
  const [copy] = store.current()?.themes ?? [];
  store.flush();
  expect([state.saves, state.lasts]).toEqual([1, 1]);
  expect(has().themes.map(({ id }) => id)).toEqual([copy?.id]);
  expect(has().chosen).toMatchObject({ light: copy?.id, dark: copy?.id });
});

it("has a theme again that is put back after it was removed", async () => {
  const { store, has } = setUp([MINE]);
  store.remove(MINE.id);
  store.put(MINE);
  expect(store.current()?.themes).toEqual([MINE]);
  await vi.advanceTimersByTimeAsync(2000);
  expect(has().themes).toEqual([MINE]);
});

it("puts the copy on only where the theme was that was changed", () => {
  const { store } = setUp();
  store.choose({ dark: ThemeId.make("ember") });
  store.change(LOFT, sized(17));
  expect(store.current()?.chosen).toMatchObject({ dark: "ember", light: store.current()?.themes[0]?.id });
});

it("takes what was changed on another device", () => {
  const { store, change, size } = setUp([MINE]);
  store.hear(change({ themes: [{ ...MINE, look: sized(13) }] }));
  expect(size()).toBe(13);
});

it("goes back to the usual one where a theme was on that is removed", async () => {
  const { store, has } = setUp([MINE]);
  store.choose({ light: MINE.id });
  store.remove(MINE.id);
  expect(store.current()).toMatchObject({ themes: [], chosen: { light: "loft" } });
  await vi.advanceTimersByTimeAsync(2000);
  expect(has()).toMatchObject({ themes: [], chosen: { light: "loft" } });
});

it("wears what the server says when a theme is gone that was to be put on", async () => {
  const { store, change } = setUp([MINE]);
  store.choose({ dark: MINE.id });
  change({ themes: [] });
  await vi.advanceTimersByTimeAsync(2000);
  expect(store.current()?.chosen.dark).toBe("loft");
});

it("finds a name that is free", () => {
  expect(freeName("Mine", [])).toBe("Mine");
  expect(freeName("Mine", [{ name: "Mine" }, { name: "Mine 2" }])).toBe("Mine 3");
  expect(freeName("Mine", [{ name: "Mine, a copy" }], ", a copy")).toBe("Mine, a copy 2");
});

it("cuts a long name for what comes behind it, so that it can be saved", () => {
  const longest = "a".repeat(60);
  const copy = freeName(longest, [], ", a copy");
  expect(copy).toBe(`${"a".repeat(52)}, a copy`);
  const others = [{ name: longest }, { name: copy }];
  expect(freeName(longest, others)).toBe(`${"a".repeat(58)} 2`);
  expect(freeName(longest, others, ", a copy")).toBe(`${"a".repeat(50)}, a copy 2`);
});
