import type { EngineId } from "@loft/domain/Engine";
import { modelIdOf, NOTHING_KNOWN, runsAgents } from "@loft/domain/Model";
import type { Model, ModelId } from "@loft/domain/Model";
import { allowedIn, enginesFor, routesFor } from "@loft/domain/whoRuns";
import type { Engine } from "@loft/engine/Engine";
import type { Resolved } from "@loft/domain/Settings";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { Changes } from "../changes/Changes.ts";
import { Harnesses } from "../providers/Harnesses.ts";
import { Providers } from "../providers/Providers.ts";
import { makeWhereOffered } from "../providers/whereOffered.ts";
import { Engines } from "./Engines.ts";
import type { RunningEngine } from "./Engines.ts";
import { listModels } from "./modelList.ts";

export const makeEngines = Effect.fn("makeEngines")(function* () {
  const { tell } = yield* Changes;
  const providers = yield* Providers;
  const harnesses = yield* Harnesses;
  const whereOffered = yield* makeWhereOffered();
  const running = new Map<EngineId, RunningEngine>();
  const coming = new Map<EngineId, Deferred.Deferred<void>>();
  /** One for each time that somebody has work for it. */
  const atWork = new Set<{ readonly by: EngineId }>();
  const arrived = yield* PubSub.sliding<void>(1);

  const models = Effect.gen(function* () {
    const provided = yield* providers.offered;
    const all = yield* Effect.forEach(
      [...running.values()],
      Effect.fnUntraced(function* ({ engine: { id, protocols, effortsOf, speedsOf, lifetimesOf, models: ownModels } }) {
        const spoken = listModels(
          provided.map(({ provider, models: offered }) => ({
            provider,
            models: offered.flatMap((model) => {
              if (!protocols.includes(model.protocol)) {
                return [];
              }
              return effortsOf === undefined || model.efforts === null
                ? [model]
                : [Object.assign({}, model, { efforts: effortsOf(model.id, model.efforts) })];
            }),
          })),
        );
        const choices = new Map(
          provided.flatMap(({ provider, models: offered }) =>
            offered.flatMap((model) => {
              const some = lifetimesOf?.(model) ?? [];
              const speeds = speedsOf?.(model) ?? [];
              return some.length < 2 && speeds.length < 2
                ? []
                : [
                    [
                      modelIdOf(provider, model.id),
                      { ...(some.length < 2 ? {} : { lifetimes: some }), ...(speeds.length < 2 ? {} : { speeds }) },
                    ] as const,
                  ];
            }),
          ),
        );
        const own = (yield* ownModels).filter((model) => !spoken.some((other) => other.id === model.id));
        return [...own, ...spoken].map((model): Model =>
          Object.assign({ facts: NOTHING_KNOWN }, model, { engine: id }, choices.get(model.id) ?? {}),
        );
      }),
    );
    // After all others, so that where nobody has chosen, nobody's plan is used for what a provider has too.
    const signedIn = (yield* harnesses.offered)
      .filter(({ engine }) => running.has(engine))
      .flatMap(({ engine, ...one }) =>
        listModels([one]).map((model): Model => Object.assign({ facts: NOTHING_KNOWN }, model, { engine })),
      );
    // Whichever engines are left for a model somewhere, it has its place among the others.
    const every = [...Map.groupBy(all.flat(), ({ id }) => id).values()]
      .flat()
      .concat(signedIn)
      .filter(({ facts }) => runsAgents(facts));
    const where = yield* whereOffered;
    // They stay in the list, so that a thread that has one is told why it cannot go on.
    return every.map((model): Model => Object.assign({}, model, where(model.provider)));
  });

  const register = Effect.fn("Engines.register")(function* (engine: Engine) {
    const gone = yield* Deferred.make<void>();
    const readOptions = Schema.decodeEffect(engine.options, { onExcessProperty: "error" });
    yield* Effect.acquireRelease(
      Effect.sync(() => running.set(engine.id, { engine, readOptions, gone: Deferred.await(gone) })),
      () =>
        Effect.suspend(() => {
          running.delete(engine.id);
          return Effect.andThen(Deferred.succeed(gone, undefined), tell("models"));
        }),
    );
    yield* tell("models");
    yield* PubSub.publish(arrived, undefined);
  });

  const whileComing: Engines["Service"]["whileComing"] = Effect.fn("Engines.whileComing")((id, work) =>
    Effect.acquireUseRelease(
      Effect.tap(Deferred.make<void>(), (over) => Effect.sync(() => coming.set(id, over))),
      () => work,
      (over) =>
        Effect.suspend(() => {
          coming.delete(id);
          return Deferred.succeed(over, undefined).pipe(
            // One that was there before may offer more by now.
            Effect.andThen(tell("models")),
            Effect.andThen(PubSub.publish(arrived, undefined)),
          );
        }),
    ),
  );

  const awaited = Effect.fnUntraced(function* (id: EngineId) {
    return yield* Effect.suspend(() => {
      const over = coming.get(id);
      return over === undefined ? Effect.void : Deferred.await(over);
    });
  });

  const working = Effect.fn("Engines.working")((id: EngineId) =>
    Effect.asVoid(
      Effect.acquireRelease(
        Effect.sync(() => {
          const one = { by: id };
          atWork.add(one);
          return one;
        }),
        (one) => Effect.sync(() => atWork.delete(one)),
      ),
    ),
  );

  const atWorkInEngines = Effect.fnUntraced(function* (id: EngineId) {
    return yield* Effect.sync(() => [...atWork].filter(({ by }) => by === id).length);
  });

  const arrivals = Stream.fromPubSub(arrived);

  const find = Effect.fnUntraced(function* (id: EngineId) {
    return yield* Effect.sync(() => running.get(id));
  });

  const list = Effect.sync(() => [...running.values()].map(({ engine }) => engine));

  const allowed = Effect.fn("Engines.allowed")((settings: Resolved) =>
    Effect.map(models, (all) => allowedIn(settings, all)),
  );

  const offering = Effect.fn("Engines.offering")(function* (
    settings: Resolved,
    model: ModelId,
    preferred?: EngineId | null,
  ) {
    return enginesFor(settings, yield* models, model, preferred)[0];
  });

  const route = Effect.fn("Engines.route")(function* (settings: Resolved, model: ModelId, preferred?: EngineId | null) {
    return routesFor(settings, yield* models, model, preferred)[0];
  });

  return Engines.of({
    register,
    whileComing,
    awaited,
    working,
    atWork: atWorkInEngines,
    arrivals,
    find,
    list,
    models,
    allowed,
    offering,
    route,
  });
});

export const EnginesLive = Layer.effect(Engines, makeEngines());
