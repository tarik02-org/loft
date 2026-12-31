// @module-tag database
import { LOOK } from "@loft/domain/testing/look";
import { OwnThemeId, ThemeId, USUAL } from "@loft/domain/Theme";
import type { Chosen, Theme } from "@loft/domain/Theme";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Themes } from "../src/themes/Themes.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";

const look = LOOK;
const make = (name: string): Theme => ({ id: OwnThemeId.make(crypto.randomUUID()), name, base: "loft", look });
const oneByOne = ({ appearance, change }: Themes["Service"]) => ({
  appearance,
  change,
  save: (theme: Theme) => change({ save: [theme], remove: [] }),
  remove: (id: OwnThemeId) => change({ save: [], remove: [id] }),
  choose: (chosen: Chosen) => change({ save: [], remove: [], chosen }),
});
/** What can be done with them, each by itself. */
const inTurn = <A, E>(use: (themes: ReturnType<typeof oneByOne>) => Effect.Effect<A, E>) =>
  onServer(Effect.flatMap(Themes, (themes) => use(oneByOne(themes))));

layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("begins with the usual one, by day and by night", () =>
    Effect.gen(function* () {
      expect(yield* inTurn(({ appearance }) => appearance)).toMatchObject({ themes: [], chosen: USUAL });
    }),
  );

  it.effect("keeps themes and which is on over a restart, with each of their values", () =>
    Effect.gen(function* () {
      const mine = { ...make("Mine"), look: { ...look, size: 17, dark: { ...look.dark, accent: "#aa5500" } } };
      yield* inTurn(({ save }) => save(mine));
      const chosen = {
        mode: "dark",
        light: ThemeId.make("ember"),
        dark: mine.id,
        motion: "off",
        closeButtons: "left",
        closeOnIcon: true,
        toolCalls: "each",
        thinking: "hidden",
        answers: "whole",
        workLine: "below",
        questions: "list",
        answeredQuestions: "row",
      } as const;
      yield* inTurn(({ choose }) => choose(chosen));
      yield* restart();
      const kept = yield* inTurn(({ appearance }) => appearance);
      expect(kept.themes).toEqual([mine]);
      expect(kept.chosen).toEqual(chosen);
      yield* inTurn(({ remove }) => remove(mine.id));
    }),
  );

  it.effect("changes the one that has the ID, also when the same is saved twice", () =>
    Effect.gen(function* () {
      const one = make("One");
      yield* inTurn(({ save }) => save(one));
      yield* inTurn(({ save }) => save({ ...one, name: "Another" }));
      const { themes } = yield* inTurn(({ save }) => save({ ...one, name: "Another" }));
      expect(themes.map(({ name }) => name)).toEqual(["Another"]);
      yield* inTurn(({ remove }) => remove(one.id));
    }),
  );

  it.effect("counts each change, so that nobody takes an older answer for news", () =>
    Effect.gen(function* () {
      const [one, two] = [make("One"), make("Two")];
      const answers = yield* inTurn(({ save }) => Effect.all([save(one), save(two)], { concurrency: "unbounded" }));
      const [before, after] = answers.toSorted((a, b) => a.revision - b.revision);
      expect(after?.revision).toBe((before?.revision ?? 0) + 1);
      expect(after?.themes).toHaveLength(2);
      const { revision } = yield* inTurn(({ remove }) => Effect.andThen(remove(one.id), remove(two.id)));
      expect(revision).toBe((after?.revision ?? 0) + 2);
    }),
  );

  it.effect("goes back to the usual one where a theme was on that is removed, and only there", () =>
    Effect.gen(function* () {
      const mine = make("Mine");
      yield* inTurn(({ save }) => save(mine));
      const other = ThemeId.make("midnight");
      yield* inTurn(({ choose }) => choose({ ...USUAL, mode: "light", light: mine.id, dark: other }));
      const { chosen } = yield* inTurn(({ remove }) => remove(mine.id));
      expect(chosen).toEqual({ ...USUAL, mode: "light", dark: other });
    }),
  );

  it.effect("leaves on what is on where another theme is not there, and does the rest", () =>
    Effect.gen(function* () {
      yield* inTurn(({ choose }) => choose({ ...USUAL, dark: ThemeId.make("ember") }));
      const missing = ThemeId.make(crypto.randomUUID());
      const { chosen } = yield* inTurn(({ choose }) =>
        choose({ ...USUAL, light: ThemeId.make("midnight"), dark: missing }),
      );
      expect(chosen).toEqual({ ...USUAL, light: "midnight", dark: "ember" });
    }),
  );

  it.effect("puts on what it makes, and lets go of another one, all in one", () =>
    Effect.gen(function* () {
      const [mine, old] = [make("Mine"), make("Old")];
      yield* inTurn(({ save }) => save(old));
      const before = yield* inTurn(({ choose }) => choose({ ...USUAL, light: old.id, dark: old.id }));
      const after = yield* inTurn(({ change }) =>
        change({ save: [mine], chosen: { ...USUAL, light: mine.id, dark: old.id }, remove: [old.id] }),
      );
      expect(after.themes).toEqual([mine]);
      expect(after.chosen).toEqual({ ...USUAL, light: mine.id });
      expect(after.revision).toBe(before.revision + 1);
      yield* inTurn(({ remove }) => remove(mine.id));
    }),
  );
});
