import { EngineId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import { ProviderName } from "@loft/domain/Provider";
import { waitFor } from "@loft/domain/testing/waiting";
import { makeSimpleEngine } from "@loft/engine/testing/SimpleEngine";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";

import { makeModelChoice } from "../src/threads/modelChoice.ts";
import { profileOf } from "./support/contracts/profileStore.ts";
import { engineNamed, makeModelsHere, providing } from "./support/kits/modelsHere.ts";

const [ROWING, SAILING] = [EngineId.make("rowing"), EngineId.make("sailing")];
const MADE = "anthropic/claude-opus-5-6";
const offeredIn = ({ engines }: Effect.Success<typeof makeModelsHere>) =>
  Effect.map(engines.models, (all) => all.map(({ id, engine }) => `${id} ${engine}`));

it.effect("offers each engine the models whose protocol it speaks, and all of them in the order they came", () =>
  Effect.gen(function* () {
    const here = yield* makeModelsHere;
    here.offers.providers = [
      providing("pier", { one: {}, two: { protocol: "google" } }),
      providing("quay", { one: {} }),
    ];
    yield* here.engines.register(engineNamed("rowing", ["anthropic-messages", "google"]));
    yield* here.engines.register(engineNamed("sailing", ["anthropic-messages"]));
    expect(yield* offeredIn(here)).toEqual([
      "pier/one rowing",
      "pier/one sailing",
      "pier/two rowing",
      "quay/one rowing",
      "quay/one sailing",
    ]);
  }),
);

it.effect("has what an engine offers itself, unless a provider has the very same", () =>
  Effect.gen(function* () {
    const here = yield* makeModelsHere;
    yield* here.engines.register({ ...makeSimpleEngine({ id: "rowing", store: new Map() }), protocols: ["google"] });
    const own = yield* here.engines.models;
    here.offers.providers = [providing("simple", { echo: { protocol: "google", window: 1000 } })];
    expect(own).toMatchObject([{ id: "simple/echo", facts: { window: null } }]);
    expect(yield* here.engines.models).toMatchObject([{ id: "simple/echo", facts: { window: 1000 } }]);
  }),
);

it.effect("has those of a program that somebody signed in to last, and only while its engine runs", () =>
  Effect.gen(function* () {
    const here = yield* makeModelsHere;
    const { models } = providing("mine", { opus: { made: MADE } });
    here.offers.signedIn = [{ provider: ProviderName.make("mine"), engine: SAILING, models }];
    here.offers.providers = [providing("pier", { opus: { made: MADE } })];
    yield* here.engines.register(engineNamed("rowing", ["anthropic-messages"]));
    expect(yield* offeredIn(here)).toEqual(["pier/opus rowing"]);
    yield* here.engines.register(engineNamed("sailing", []));
    expect(yield* offeredIn(here)).toEqual(["pier/opus rowing", "mine/opus sailing"]);
    // So nobody's plan is used where nobody has chosen.
    const settings = yield* here.settings;
    expect((yield* here.engines.route(settings, ModelId.make("mine/opus")))?.engine).toBe(SAILING);
    expect((yield* here.engines.route(settings, ModelId.make("pier/opus")))?.id).toBe("pier/opus");
  }),
);

it.effect(
  "has nobody use a provider that is turned off, whatever a place says, and tells who has one of its models",
  () =>
    Effect.gen(function* () {
      const here = yield* makeModelsHere;
      const model = ModelId.make("pier/opus");
      here.offers.providers = [
        providing("pier", { opus: { made: MADE } }),
        providing("quay", { opus: { made: MADE } }),
      ];
      here.says.settings = { providers: { pier: true } };
      yield* here.engines.register(engineNamed("rowing", ["anthropic-messages"]));
      const profile = yield* here.profiles.create(profileOf({ name: "Careful", model, engine: ROWING }));
      const { checkModel, usableChoice } = yield* Effect.provideContext(makeModelChoice(), here.context);
      const settings = yield* here.settings;
      const of = { model, engine: ROWING };
      yield* checkModel(settings, of);
      here.offers.off = ["pier"];
      expect((yield* here.engines.allowed(settings)).map(({ id }) => id)).toEqual(["quay/opus"]);
      // The same model of another one is there all the same.
      expect((yield* here.engines.route(settings, model))?.id).toBe("quay/opus");
      expect(yield* usableChoice({ profile: profile.id }, { settings, effort: null })).toBeUndefined();
      const refused = yield* Effect.forEach([[], ["Careful"], [undefined, true]] as const, ([name, isForOutside]) =>
        Effect.flip(checkModel(settings, of, name, isForOutside)),
      );
      expect(refused).toMatchObject([
        {
          reason: { _tag: "TurnedOff" },
          detail: "pier is turned off in Settings → Models. Turn it on, or choose another model.",
        },
        {
          reason: { _tag: "TurnedOff" },
          detail: expect.stringContaining("The profile “Careful” uses a model of pier"),
        },
        { reason: { _tag: "TurnedOff" }, detail: "Models of pier are turned off there." },
      ]);
      here.offers.off = [];
      yield* checkModel(settings, of);
    }),
);

it.effect("offers on an engine only the levels that it can have a model work at, and says how long that is kept", () =>
  Effect.gen(function* () {
    const here = yield* makeModelsHere;
    here.offers.providers = [providing("pier", { thinks: { efforts: ["off", "low", "high"] }, unknown: {} })];
    yield* here.engines.register(
      engineNamed("rowing", ["anthropic-messages"], {
        effortsOf: (_, efforts) => efforts.filter((level) => level !== "off"),
        lifetimesOf: ({ id }) => (id === "thinks" ? [5, 60] : [5]),
      }),
    );
    const [thinks, unknown] = yield* here.engines.models;
    expect(thinks).toMatchObject({ efforts: ["low", "high"], lifetimes: [5, 60] });
    // Of one that nobody knows anything of nobody says that it thinks, and one length of time is no choice.
    expect(unknown?.efforts).toEqual(["off"]);
    expect(unknown).not.toHaveProperty("lifetimes");
  }),
);

it.effect("offers nothing of an engine that is gone, and tells who works with it", () =>
  Effect.gen(function* () {
    const { engines, offers } = yield* makeModelsHere;
    offers.providers = [providing("pier", { one: {} })];
    const running = yield* Effect.scoped(
      Effect.gen(function* () {
        yield* engines.register(engineNamed("rowing", ["anthropic-messages"]));
        expect(yield* engines.models).toHaveLength(1);
        return yield* Effect.fromNullishOr(yield* engines.find(ROWING));
      }),
    );
    yield* running.gone.pipe(waitFor("the end of the engine"));
    expect([yield* engines.models, yield* engines.list, yield* engines.find(ROWING)]).toEqual([[], [], undefined]);
  }),
);

it.effect("has whoever needs an engine wait while that is on its way, and not for one that nobody brings", () =>
  Effect.gen(function* () {
    const { engines } = yield* makeModelsHere;
    const go = yield* Deferred.make<void>();
    const coming = yield* Effect.forkChild(
      engines.whileComing(ROWING, Effect.andThen(Deferred.await(go), engines.register(engineNamed("rowing", [])))),
      { startImmediately: true },
    );
    yield* engines.awaited(SAILING);
    const waiting = yield* Effect.forkChild(Effect.andThen(engines.awaited(ROWING), engines.find(ROWING)), {
      startImmediately: true,
    });
    expect(waiting.pollUnsafe()).toBeUndefined();
    yield* Deferred.succeed(go, undefined);
    yield* Fiber.join(coming);
    expect((yield* Fiber.join(waiting))?.engine.id).toBe(ROWING);
  }),
);

it.effect("says so when an engine came, by itself or with a plugin that is ready", () =>
  Effect.gen(function* () {
    const { engines } = yield* makeModelsHere;
    const next = Effect.forkChild(Stream.runHead(engines.arrivals), { startImmediately: true });
    const [first, second] = [yield* next, engines.register(engineNamed("rowing", []))];
    yield* second;
    yield* Fiber.join(first).pipe(waitFor("the first engine"));
    const later = yield* next;
    yield* engines.whileComing(SAILING, Effect.void);
    yield* Fiber.join(later).pipe(waitFor("the plugin"));
  }),
);
