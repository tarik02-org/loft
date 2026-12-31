import { EngineId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import type { SaveProfile } from "@loft/domain/Profile";
import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { workingWith } from "../src/threads/workingWith.ts";
import { profileOf } from "./support/contracts/profileStore.ts";
import { engineNamed, makeModelsHere, providing } from "./support/kits/modelsHere.ts";

// What `docs/internals/models.md` says of how a model works. The rules themselves are in `howModelsWork.test.ts` of the
// domain.

const ROWING = EngineId.make("rowing");
const SAILING = EngineId.make("sailing");
const Options = Schema.Struct({ pace: Schema.optionalKey(Schema.Int) });
const THINKS = ModelId.make("pier/thinks");

/** A thread with a model that thinks and takes in a million tokens, and what it is answered with. */
const begun = Effect.gen(function* () {
  const here = yield* makeModelsHere;
  here.offers.providers = [
    providing("pier", { thinks: { window: 1_000_000, efforts: ["off", "low", "medium", "high"] } }),
  ];
  yield* here.engines.register(
    engineNamed("rowing", ["anthropic-messages"], { lifetimesOf: () => [5, 60], options: Options }),
  );
  here.thread.choice = { ...here.thread.choice, model: THINKS };
  const works = Effect.gen(function* () {
    const { settings } = yield* workingWith(yield* here.threadNow);
    return settings;
  }).pipe(Effect.provideContext(here.context));
  return {
    ...here,
    works,
    /** How hard it thinks, and from how many tokens on it is summed up. */
    asked: Effect.map(works, ({ effort, compactAt }) => [effort, compactAt]),
    choose: (more: Partial<(typeof here)["thread"]["choice"]>) => {
      here.thread.choice = { ...here.thread.choice, ...more };
    },
    useProfile: Effect.fnUntraced(function* (more: Partial<SaveProfile>) {
      const { id } = yield* here.profiles.create(profileOf({ model: THINKS, ...more }));
      here.thread.choice = yield* here.profiles.choose(
        { profile: id },
        { settings: yield* here.settings, effort: null },
      );
    }),
  };
});

it.effect("works as settings say now, and keeps only what a person chose for the thread", () =>
  Effect.gen(function* () {
    const { asked, choose, says } = yield* begun;
    says.settings = { modelSettings: { "*": { effort: "low", context: 200_000 } } };
    expect(yield* asked).toEqual(["low", 160_000]);
    says.settings = { modelSettings: { "*": { effort: "high", context: 400_000 } } };
    expect(yield* asked).toEqual(["high", 320_000]);
    choose({ effort: "medium", context: 500_000 });
    says.settings = { modelSettings: { "*": { effort: "low", context: 200_000 } } };
    expect(yield* asked).toEqual(["medium", 400_000]);
    choose({ effort: null, context: null });
    expect(yield* asked).toEqual(["low", 160_000]);
  }),
);

it.effect("goes on within a limit that came later, and as was chosen once that is gone", () =>
  Effect.gen(function* () {
    const { asked, choose, says } = yield* begun;
    choose({ effort: "high", context: 1_000_000 });
    says.settings = {
      limits: [
        { models: "*", most: { effort: "low" } },
        { models: THINKS, most: { context: 100_000 } },
      ],
    };
    expect(yield* asked).toEqual(["low", 80_000]);
    says.settings = {};
    expect(yield* asked).toEqual(["high", 800_000]);
  }),
);

it.effect("holds a limit for profiles too, whatever they say of when to sum up", () =>
  Effect.gen(function* () {
    const { asked, says, useProfile } = yield* begun;
    says.settings = {
      limits: [
        { models: "*", most: { effort: "medium" } },
        { models: "*", most: { context: 200_000 } },
      ],
    };
    yield* useProfile({ effort: "high", compactAt: { _tag: "Percent", percent: 50 } });
    expect(yield* asked).toEqual(["medium", 100_000]);
  }),
);

it.effect("has an engine work by its own options as settings say, and those of a profile before them", () =>
  Effect.gen(function* () {
    const { says, useProfile, works } = yield* begun;
    says.settings = { modelSettings: { "*": { options: { [ROWING]: { pace: 1, crew: 8 }, another: { pace: 9 } } } } };
    expect(yield* works).toMatchObject({ options: { pace: 1, crew: 8 }, maxSteps: null });
    yield* useProfile({ options: { pace: 2 }, maxSteps: 3 });
    expect(yield* works).toMatchObject({ options: { pace: 2, crew: 8 }, maxSteps: 3 });
  }),
);

it.effect("has the provider keep a conversation as was chosen, and that of a subagent as is usual for these", () =>
  Effect.gen(function* () {
    const { choose, context, threadNow, works } = yield* begun;
    const parent = { threadId: ThreadId.make("00000000-0000-4000-8000-000000000003") } as never;
    const ofSubagent = Effect.flatMap(threadNow, (thread) => workingWith({ ...thread, parent })).pipe(
      Effect.provideContext(context),
    );
    expect((yield* works).cache).toBe(60);
    expect((yield* ofSubagent).settings.cache).toBe(5);
    choose({ cache: 5 });
    expect((yield* works).cache).toBe(5);
  }),
);

it.effect(
  "goes on with the next level where the engine lacks the one that was chosen, and knows a model that is gone",
  () =>
    Effect.gen(function* () {
      const { asked, choose, engines, offers, works } = yield* begun;
      yield* engines.register(
        engineNamed("sailing", ["anthropic-messages"], {
          effortsOf: (_, all) => all.filter((level) => level !== "off"),
        }),
      );
      choose({ effort: "off", engine: ROWING });
      expect(yield* asked).toEqual(["off", 800_000]);
      choose({ engine: SAILING });
      expect(yield* asked).toEqual(["low", 800_000]);
      offers.providers = [];
      expect(yield* works).toMatchObject({
        model: { id: THINKS, window: null, price: null },
        effort: "off",
        compactAt: null,
      });
    }),
);
