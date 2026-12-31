import type { ModelId, Model } from "@loft/domain/Model";
import type { EngineId } from "@loft/domain/Engine";
import type { Resolved } from "@loft/domain/Settings";
import type { Engine, EngineOptions } from "@loft/engine/Engine";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";

/** An engine for as long as its plugin runs. */
export interface RunningEngine {
  readonly engine: Engine;
  /** Reads options of its own, and fails for others. */
  readonly readOptions: (options: EngineOptions) => Effect.Effect<EngineOptions, Schema.SchemaError>;
  /** Never answers while it runs. */
  readonly gone: Effect.Effect<void>;
}

/** What can run agents now. Engines come from plugins, and go with them. */
export class Engines extends Context.Service<
  Engines,
  {
    readonly register: (engine: Engine) => Effect.Effect<void, never, Scope.Scope>;
    /** Does what an engine comes with. Until that is over, `awaited` does not answer. */
    readonly whileComing: <A, E, R>(id: EngineId, work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    /** Answers at once if nobody is about to register it. */
    readonly awaited: (id: EngineId) => Effect.Effect<void>;
    /** Counts as its work until the scope closes. */
    readonly working: (id: EngineId) => Effect.Effect<void, never, Scope.Scope>;
    /** How many agents work with it on this server. */
    readonly atWork: (id: EngineId) => Effect.Effect<number>;
    /** Whenever another one came. */
    readonly arrivals: Stream.Stream<void>;
    readonly find: (id: EngineId) => Effect.Effect<RunningEngine | undefined>;
    readonly list: Effect.Effect<ReadonlyArray<Engine>>;
    /** Of all engines, and for each model in the order they came: those they have themselves, and those of providers whose protocol they speak. */
    readonly models: Effect.Effect<ReadonlyArray<Model>>;
    /** Those of them that may be used where the settings are these. */
    readonly allowed: (settings: Resolved) => Effect.Effect<ReadonlyArray<Model>>;
    /** The engine for a model of that provider that nobody chose one for, where the settings are these: see `enginesFor`. */
    readonly offering: (
      settings: Resolved,
      model: ModelId,
      preferred?: EngineId | null,
    ) => Effect.Effect<EngineId | undefined>;
    /** The same where the provider is not chosen either: see `routesFor`. */
    readonly route: (
      settings: Resolved,
      model: ModelId,
      preferred?: EngineId | null,
    ) => Effect.Effect<Model | undefined>;
  }
>()("@loft/server/engines/Engines") {}
