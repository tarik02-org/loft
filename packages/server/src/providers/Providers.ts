import type { CredentialRef } from "@loft/domain/Credential";
import type { ModelId } from "@loft/domain/Model";
import type * as Provider from "@loft/domain/Provider";
import type { ThreadId } from "@loft/domain/Thread";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { TurnLimits } from "@loft/domain/TurnSlot";
import type { Zones } from "@loft/domain/Zones";
import type { ModelCatalog } from "@loft/plugin/server/ModelCatalog";
import type { ModelProvider, ProvidedModel } from "@loft/plugin/server/Models";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import type * as Scope from "effect/Scope";

import type { Known } from "./known.ts";

export interface OfferedModels {
  readonly provider: Provider.ProviderName;
  readonly models: ReadonlyArray<ProvidedModel>;
}

/** The services that answer for models: those that people set up, and those that a variable has the key of. */
export class Providers extends Context.Service<
  Providers,
  {
    /** Also those that are broken, so that a person can save them anew or remove them. Nobody else gets those. */
    readonly list: Effect.Effect<ReadonlyArray<Provider.Provider>>;
    readonly presets: Effect.Effect<ReadonlyArray<Provider.ProviderPreset>>;
    /** What people may choose, without any secret. */
    readonly offered: Effect.Effect<ReadonlyArray<OfferedModels>>;
    /** The same with keys, for engines. One whose key cannot be read is left out. */
    readonly opened: Effect.Effect<ReadonlyArray<ModelProvider>>;
    /** Adds one or changes it, once it has listed its models or said that it has no list. */
    readonly save: (
      name: Provider.ProviderName,
      input: Provider.SaveProvider,
    ) => Effect.Effect<Provider.Provider, Provider.ProviderUnavailable | Rejected>;
    /** Asks again which models it has, and one of each protocol for a word. */
    readonly check: (name: Provider.ProviderName) => Effect.Effect<Provider.ProviderCheck, NotFound>;
    readonly saveModels: (
      name: Provider.ProviderName,
      models: ReadonlyArray<Provider.SaveModel>,
    ) => Effect.Effect<Provider.Provider, NotFound>;
    readonly addModel: (name: Provider.ProviderName, id: string) => Effect.Effect<Provider.Provider, NotFound>;
    readonly removeModel: (name: Provider.ProviderName, id: string) => Effect.Effect<Provider.Provider, NotFound>;
    /** How each of them looks. */
    readonly marks: Effect.Effect<ReadonlyArray<Provider.MarkedProvider>>;
    /** `null` for the usual look. */
    readonly setMark: (name: string, mark: Provider.ProviderMark | null) => Effect.Effect<void, NotFound>;
    /** Those that somebody has said it of, by their names; all others are in all zones. Of programs too. */
    readonly zones: Effect.Effect<ReadonlyMap<string, Zones>>;
    readonly setZones: (name: string, zones: Zones) => Effect.Effect<void, NotFound>;
    /** How many turns may be at work there, whatever it is. */
    readonly setTurnLimits: (name: string, limits: TurnLimits) => Effect.Effect<void, NotFound>;
    /** Answers with the key that was written for it, which is still there: `removeProvider` sees to that. */
    readonly remove: (name: Provider.ProviderName) => Effect.Effect<CredentialRef | null>;
    /** Writes down that a model was asked, by its whole name, and for which thread. */
    readonly used: (model: ModelId, threadId: ThreadId) => Effect.Effect<void>;
    /** Those of variables, whether a provider has them or a person's own one took its name. */
    readonly variables: ReadonlyArray<{ readonly variable: string; readonly key: Redacted.Redacted }>;
    /** What catalogs know of a model by its maker's name for it, whoever provides it. */
    readonly knownOf: (name: string) => Effect.Effect<Pick<Known, "name" | "made" | "facts">>;
    /** What is known of models, for as long as the scope is open. */
    readonly know: (catalog: ModelCatalog) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@loft/server/providers/Providers") {}
