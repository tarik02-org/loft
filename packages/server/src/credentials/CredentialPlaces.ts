import type { Credential, CredentialRef, StoreName } from "@loft/domain/Credential";
import type { NotFound } from "@loft/domain/error";
import type { Passkey } from "@loft/domain/Passkey";
import type { PluginId } from "@loft/domain/Plugin";
import type { ZoneId } from "@loft/domain/Zone";
import type { ThreadId } from "@loft/domain/Thread";
import type { PasswordPlace, PlaceClosed } from "@loft/plugin/server/PasswordPlaces";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import type * as Scope from "effect/Scope";

import type { NoToken, StoreUnavailable } from "./Credentials.ts";
import type { OneTimeCode } from "./oneTimeCode.ts";
import type { CredentialValue } from "./value.ts";

export interface PlaceOfPlugin extends PasswordPlace {
  readonly plugin: PluginId;
}

/** What a place of a plugin keeps. */
export interface PlacedCredential extends Credential {
  /** Of a login. */
  readonly username?: string;
  /** Of a key. */
  readonly publicKey?: string;
  readonly place: Pick<PlaceOfPlugin, "title" | "plugin">;
  readonly folders: ReadonlyArray<string>;
  /** As its place says, if that does. */
  readonly id?: string;
  readonly changedAt?: number;
}

/** One that threads may ask for, wherever it is kept. */
export interface AnyCredential extends Credential {
  /** The one thread that it is for, if it is for no other. */
  readonly threadId: ThreadId | null;
  /** Of a login, where that is known without opening it. */
  readonly username?: string;
  /** What it stays known by. Another one that gets its name later has another. */
  readonly identity: string;
  /** When it got another value, in milliseconds since the epoch; none if it did not, or nobody knows. */
  readonly changedAt: number | null;
}

/**
 * All that threads and people can use: what Loft keeps itself, `Credentials`, and what places of plugins keep. As there,
 * whoever reads a value for an agent asks `Access` first.
 */
export class CredentialPlaces extends Context.Service<
  CredentialPlaces,
  {
    /** Refused with a defect if there is another one of the name. */
    readonly register: (place: PlaceOfPlugin) => Effect.Effect<void, never, Scope.Scope>;
    readonly placed: Effect.Effect<ReadonlyArray<PlacedCredential>>;
    /** Those of Loft's own first. */
    readonly all: Effect.Effect<ReadonlyArray<AnyCredential>>;
    readonly current: (
      ref: CredentialRef,
    ) => Effect.Effect<CredentialValue, NotFound | StoreUnavailable | NoToken | PlaceClosed>;
    /** Those that new credentials can go to, of one zone or of all. */
    readonly writable: (
      id?: ZoneId,
    ) => Effect.Effect<ReadonlyArray<PlaceOfPlugin & Required<Pick<PasswordPlace, "writing">>>>;
    /** Those of a zone, and whether Loft may add something there. */
    readonly ofZone: (
      id: ZoneId,
    ) => Effect.Effect<ReadonlyArray<Pick<PlaceOfPlugin, "name" | "title"> & { readonly isWritable: boolean }>>;
    /** The place of a plugin that has this name, or none. */
    readonly place: (name: StoreName) => PlaceOfPlugin | undefined;
    /** What signs in in the place of its password; nothing if it has none. */
    readonly passkey: (ref: CredentialRef) => Effect.Effect<Passkey | undefined, StoreUnavailable | PlaceClosed>;
    readonly keepPasskey: (ref: CredentialRef, passkey: Passkey) => Effect.Effect<void, PlaceClosed>;
    /** Of a login. Where it is kept, the one before is too, for a while. All else of it stays. */
    readonly changePassword: (
      ref: CredentialRef,
      password: Redacted.Redacted,
    ) => Effect.Effect<void, NotFound | StoreUnavailable | PlaceClosed>;
    readonly codeNow: (ref: CredentialRef) => Effect.Effect<OneTimeCode | undefined, StoreUnavailable | PlaceClosed>;
  }
>()("@loft/server/credentials/CredentialPlaces") {}
