import type { EngineId } from "@loft/domain/Engine";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { Harness, HarnessKind, SaveHarness } from "@loft/domain/Harness";
import type { ModelId } from "@loft/domain/Model";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { MarkedProvider, ProviderName } from "@loft/domain/Provider";
import type { HarnessProgram, PlacedHarness } from "@loft/plugin/server/Harnesses";
import type { ProvidedModel } from "@loft/plugin/server/Models";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { HarnessUpdate } from "./harnessUpdates.ts";

/** A model with what is known of it, but for how it is spoken to: that is between the engine and its program. */
export type SignedInModel = Omit<ProvidedModel, "protocol" | "baseUrl">;

export interface OfferedHarness {
  readonly provider: ProviderName;
  /** That of the plugin which knows the program. */
  readonly engine: EngineId;
  readonly models: ReadonlyArray<SignedInModel>;
}

/**
 * Programs that people have signed in to, whose models are offered beside those of providers:
 * `docs/internals/models.md`.
 */
export class Harnesses extends Context.Service<
  Harnesses,
  {
    readonly list: Effect.Effect<ReadonlyArray<Harness>>;
    readonly shell: (name: string) => Effect.Effect<
      {
        readonly environmentId: EnvironmentId;
        readonly program: string;
        readonly env: Readonly<Record<string, string>>;
      },
      NotFound
    >;
    readonly kinds: Effect.Effect<ReadonlyArray<HarnessKind>>;
    /** Adds one or changes it, and asks it how it does. */
    readonly save: (harness: SaveHarness) => Effect.Effect<Harness, NotFound | Rejected>;
    /** Asks it, and keeps what it said. */
    readonly look: (name: string) => Effect.Effect<Harness, NotFound>;
    readonly remove: (name: string) => Effect.Effect<void>;
    readonly marks: Effect.Effect<ReadonlyArray<MarkedProvider>>;
    /** Of the kinds that run now. */
    readonly offered: Effect.Effect<ReadonlyArray<OfferedHarness>>;
    /** The one that offers a model, by its name, whether its kind runs now or not; `null` if none does. */
    readonly behind: (model: ModelId) => Effect.Effect<string | null>;
    readonly there: Effect.Effect<ReadonlyArray<PlacedHarness>>;
    /** Those whose program Loft has installed, and that are on. */
    readonly updates: Effect.Effect<ReadonlyArray<HarnessUpdate>>;
    /** Asks the makers now which versions are the newest. */
    readonly check: Effect.Effect<void>;
    /** Until the scope closes. */
    readonly know: (program: HarnessProgram, engine: EngineId) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@loft/server/providers/Harnesses") {}
