import { CredentialRef } from "@loft/domain/Credential";
import * as Provider from "@loft/domain/Provider";
import type { NotFound } from "@loft/domain/error";
import type { TurnLimits } from "@loft/domain/TurnSlot";
import type { Zones } from "@loft/domain/Zones";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlError from "effect/sql/SqlError";

/** A provider that a person set up. */
export const StoredProvider = Schema.Struct({
  name: Provider.ProviderName,
  baseUrl: Schema.String,
  protocol: Schema.NullOr(Provider.AgentProtocol),
  credential: Schema.NullOr(CredentialRef),
  /** Its key was written for it alone, and goes with it. Without this, it is one that a person chose. */
  ownsKey: Schema.Boolean,
  /** Sealed. */
  headers: Schema.NullOr(Schema.Uint8Array),
  headerNames: Schema.Array(Schema.String),
  offersAll: Schema.Boolean,
  /** Those that it listed when it was asked last. */
  models: Schema.Array(Schema.String),
});
export type StoredProvider = typeof StoredProvider.Type;

/** What a person said of a model. Its provider may be one of a variable, which is not stored. */
export const StoredModel = Schema.Struct({
  provider: Schema.String,
  model: Schema.String,
  own: Provider.OwnModel,
  isTyped: Schema.Boolean,
});
export type StoredModel = typeof StoredModel.Type;

/**
 * As the list has them: also one that is not as its schema says, with what can be read of it and nothing in place of the
 * rest.
 */
export type ListedProvider = StoredProvider & { readonly isBroken: boolean };
export type ListedModel = StoredModel & { readonly isBroken: boolean };

/** The tables `providers`, `provider_models`, `provider_marks`, `provider_places`, `provider_zones` and `provider_limits`. */
export class ProviderStore extends Context.Service<
  ProviderStore,
  {
    readonly all: Effect.Effect<
      {
        readonly providers: ReadonlyArray<StoredProvider>;
        readonly models: ReadonlyArray<StoredModel>;
        /** By the names of providers. */
        readonly marks: ReadonlyArray<{ readonly id: string; readonly mark: Provider.ProviderMark }>;
      },
      SqlError.SqlError
    >;
    /** For all but a look at whether each row is as it should be. Those that are broken are said in the log. */
    readonly list: Effect.Effect<
      { readonly providers: ReadonlyArray<ListedProvider>; readonly models: ReadonlyArray<ListedModel> },
      SqlError.SqlError
    >;
    /** The providers alone. */
    readonly listProviders: Effect.Effect<ReadonlyArray<ListedProvider>, SqlError.SqlError>;
    /** The same, for who writes what it has read: nobody else changes one until the transaction ends. */
    readonly locked: Effect.Effect<ReadonlyArray<ListedProvider>, SqlError.SqlError>;
    /** In place of the one that has this name, if there is one, broken or not. */
    readonly save: (provider: StoredProvider) => Effect.Effect<void, SqlError.SqlError>;
    /** Of the service at this address: a provider that has another one by now is left as it is. */
    readonly setListed: (
      provider: Pick<StoredProvider, "name" | "baseUrl">,
      models: ReadonlyArray<string>,
    ) => Effect.Effect<void, SqlError.SqlError>;
    /** With all that was said of its models, and how it looks. */
    readonly remove: (name: Provider.ProviderName) => Effect.Effect<void, SqlError.SqlError>;
    /** One of which nothing is said any more is forgotten, unless it was typed in. */
    readonly sayOfModels: (
      name: Provider.ProviderName,
      models: ReadonlyArray<Provider.SaveModel>,
    ) => Effect.Effect<void, SqlError.SqlError>;
    readonly typeModel: (name: Provider.ProviderName, id: string) => Effect.Effect<void, SqlError.SqlError>;
    /** How people want providers to look, by their names. One that cannot be read is left out, and said in the log. */
    readonly marks: Effect.Effect<ReadonlyMap<string, Provider.ProviderMark>, SqlError.SqlError>;
    readonly setMark: (name: string, mark: Provider.ProviderMark | null) => Effect.Effect<void, SqlError.SqlError>;
    /** For which zones they are, by their names. One that nobody has said it of is in all, and not here. */
    readonly zones: Effect.Effect<ReadonlyMap<string, Zones>, SqlError.SqlError>;
    readonly setZones: (name: string, zones: Zones) => Effect.Effect<void, NotFound | SqlError.SqlError>;
    /** By the names of providers, where any are set. */
    readonly turnLimits: Effect.Effect<ReadonlyMap<string, TurnLimits>, SqlError.SqlError>;
    readonly setTurnLimits: (name: string, limits: TurnLimits) => Effect.Effect<void, SqlError.SqlError>;
    readonly forgetTyped: (name: Provider.ProviderName, id: string) => Effect.Effect<void, SqlError.SqlError>;
  }
>()("@loft/server/providers/ProviderStore") {}
