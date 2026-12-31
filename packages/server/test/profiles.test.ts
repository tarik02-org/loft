import { EngineId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import { ProfileId } from "@loft/domain/Profile";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { profileOf } from "./support/contracts/profileStore.ts";
import { engineNamed, makeModelsHere, providing } from "./support/kits/modelsHere.ts";

const [ROWING, SAILING] = [EngineId.make("rowing"), EngineId.make("sailing")];
const Options = Schema.Struct({ pace: Schema.optionalKey(Schema.Int) });

it.effect("takes only options that the engine has, and keeps what that reads and offers no more", () =>
  Effect.gen(function* () {
    const { engines, profiles } = yield* makeModelsHere;
    yield* engines.register(engineNamed("rowing", [], { name: "Rowing", options: Options, formerOptions: ["crew"] }));
    const wrong = yield* Effect.flip(profiles.create(profileOf({ options: { pace: "fast" } })));
    const unknown = yield* Effect.flip(profiles.create(profileOf({ options: { nonsense: 1 } })));
    const { id, ...made } = yield* profiles.create(profileOf({ options: { crew: 8 } }));
    const { options } = yield* profiles.update(id, { ...made, options: { ...made.options, pace: 30 } });
    const later = yield* Effect.flip(profiles.update(id, { ...made, options: { nonsense: 1 } }));
    expect([wrong, unknown, later]).toMatchObject([
      { reason: "Invalid" },
      { reason: "Invalid" },
      { reason: "Invalid" },
    ]);
    expect(unknown.message).toContain("Rowing doesn't accept these options");
    expect(options).toEqual({ crew: 8, pace: 30 });
    // One of an engine that is turned off is kept as it is.
    const off = yield* profiles.create(profileOf({ engine: SAILING, options: { nonsense: 1 } }));
    expect(off.options).toEqual({ nonsense: 1 });
  }),
);

it.effect("gives all that a profile says, whatever else was wanted, and nothing of one that is gone", () =>
  Effect.gen(function* () {
    const { profiles, settings } = yield* makeModelsHere;
    const plain = { settings: yield* settings, effort: "high", context: 1000, cache: 5 } as const;
    const input = profileOf({
      effort: "low",
      speed: "ultrafast",
      maxSteps: 3,
      handover: "record",
      options: { pace: 1 },
    });
    const { id } = yield* profiles.create(input);
    expect(yield* profiles.choose({ profile: id }, plain)).toEqual({
      model: input.model,
      engine: ROWING,
      effort: "low",
      speed: "ultrafast",
      context: null,
      cache: null,
      profileId: id,
      setup: { profile: input.name, compactAt: null, maxSteps: 3, handover: "record", options: { pace: 1 } },
    });
    expect((yield* profiles.choose(input.model, { ...plain, speed: "fast" })).speed).toBe("fast");
    yield* profiles.remove(id);
    expect(yield* Effect.flip(profiles.choose({ profile: id }, plain))).toMatchObject({ _tag: "NotFound" });
    const gone = ProfileId.make("00000000-0000-4000-8000-000000000009");
    expect(yield* Effect.flip(profiles.update(gone, input))).toMatchObject({ _tag: "NotFound" });
  }),
);

it.effect("finds who runs a model as settings say, unless somebody says the engine", () =>
  Effect.gen(function* () {
    const { engines, offers, profiles, says, settings } = yield* makeModelsHere;
    const made = "anthropic/claude-opus-5-6";
    const [PIER, QUAY] = [ModelId.make("pier/claude-opus-5-6"), ModelId.make("quay/claude-opus-5-6")];
    offers.providers = [
      providing("pier", { "claude-opus-5-6": { made } }),
      providing("quay", { "claude-opus-5-6": { made } }),
    ];
    yield* engines.register(engineNamed("rowing", ["anthropic-messages"]));
    yield* engines.register(engineNamed("sailing", ["anthropic-messages"]));
    const choose = Effect.fnUntraced(function* (
      more: { readonly engine?: EngineId; readonly preferred?: EngineId } = {},
    ) {
      const plain = { settings: yield* settings, effort: "low", context: 1000, ...more } as const;
      const { model, engine, effort, context, setup } = yield* profiles.choose(PIER, plain);
      return [model, engine, effort, context, setup];
    });
    expect(yield* choose()).toEqual([PIER, ROWING, "low", 1000, null]);
    expect(yield* choose({ preferred: SAILING })).toEqual([PIER, SAILING, "low", 1000, null]);
    says.settings = { engines: { Claude: { engine: SAILING, providers: ["quay"] } } };
    expect(yield* choose()).toEqual([QUAY, SAILING, "low", 1000, null]);
    expect(yield* choose({ engine: ROWING })).toEqual([PIER, ROWING, "low", 1000, null]);
    // Nobody offers it now.
    offers.providers = [];
    expect(yield* choose()).toEqual([PIER, null, "low", 1000, null]);
  }),
);
