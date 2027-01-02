import type { PluginPlace, StorageKindId, StorageSettings } from "@loft/domain/Storage";
import { taggedReason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { Opening } from "../Opening.ts";
import type { SignInWith } from "./Keychain.ts";

/** `Missing`: there is no such blob. `Damaged`: it is not what was put there. `Unavailable`: the store does not answer, or refuses. */
export class BlobProblem extends Schema.TaggedError<BlobProblem>()("BlobProblem", {
  reason: Schema.Union([taggedReason("Missing"), taggedReason("Damaged"), taggedReason("Unavailable")]),
  /** Shown to people. */
  detail: Schema.String,
  /** What the store answered, for the log. */
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

/** What bytes are, without them: how many, and their SHA-256 in hex digits. */
export interface BlobMeasure {
  readonly size: number;
  readonly sha256: string;
}

/** A request that whoever has it can make once or more, for some minutes. It is a secret as long as it can be made. */
export interface SignedRequest {
  readonly url: Redacted.Redacted;
  /** They belong to it, and nothing works without them. */
  readonly headers: Readonly<Record<string, string>>;
}

/** Lets a machine write and read blobs by itself, each by an address for only that, so that it gets no key. */
export interface DirectBlobs {
  /**
   * Whether the store refuses bytes that an address is not for, and can say what it has: one that does neither is not
   * used so. It is tried with a blob of this name, which is gone afterwards.
   */
  readonly holds: (name: string) => Effect.Effect<boolean, BlobProblem>;
  /** To `PUT` these bytes there, and no others. */
  readonly toPut: (name: string, measure: BlobMeasure) => Effect.Effect<SignedRequest, BlobProblem>;
  /** To `GET` it. */
  readonly toGet: (name: string) => Effect.Effect<SignedRequest, BlobProblem>;
  /** What the store itself says of what it has. */
  readonly measure: (name: string) => Effect.Effect<BlobMeasure, BlobProblem>;
}

/** Bytes by their names, such as `machines/<id>/<part>`. Each is written once, whole, and held in memory meanwhile. */
export interface BlobStore {
  readonly put: (name: string, bytes: Uint8Array) => Effect.Effect<void, BlobProblem>;
  readonly get: (name: string) => Effect.Effect<Uint8Array, BlobProblem>;
  /** The names that begin so, which ends with a slash. */
  readonly list: (folder: string) => Effect.Effect<ReadonlyArray<string>, BlobProblem>;
  /** Nothing if it is not there. */
  readonly remove: (name: string) => Effect.Effect<void, BlobProblem>;
  /** If it has such addresses. Without it, all goes through Loft's server. */
  readonly direct?: DirectBlobs;
}

/** What the credential of a storage has now. Ask each time and keep nothing, so that a new one counts at once. */
export type StorageSignIn = Effect.Effect<Pick<SignInWith, "token" | "username">, BlobProblem>;

/** Somewhere that files and archives can be kept, which sees only what is encrypted already. */
export interface StorageKind {
  readonly id: StorageKindId;
  /** One of them, as its settings say. It is opened each time that something is done there. */
  readonly open: (settings: StorageSettings, signIn: StorageSignIn) => Effect.Effect<BlobStore, BlobProblem>;
}

interface StorageKindOptions<Settings> {
  /** The plugin's own ID, or one that begins with it. The same after a restart: storages remember it. */
  readonly id: StorageKindId;
  /** For people. */
  readonly name: string;
  /** What the form in the app asks for, beside the credential. */
  readonly settings: Schema.Codec<Settings, unknown>;
  readonly open: (settings: Settings, signIn: StorageSignIn) => BlobStore;
}

export const storageKind = <Settings>({ id, name, settings, open }: StorageKindOptions<Settings>): StorageKind => {
  const read = Schema.decodeUnknownEffect(settings);
  return {
    id,
    open: (said, signIn) =>
      read(said).pipe(
        Effect.catchTag("SchemaError", (cause) =>
          Effect.fail(
            new BlobProblem({
              reason: { _tag: "Unavailable" },
              detail: `These settings aren't valid for ${name}`,
              cause,
            }),
          ),
        ),
        Effect.map((one) => open(one, signIn)),
      ),
  };
};

/**
 * Where else than in the folder of the server files and archives can be kept. Loft does all the rest: it tries a storage
 * before it is taken, says what goes where, moves things and sweeps up.
 */
export class StorageKinds extends Opening<
  StorageKinds,
  StorageKind,
  {
    /**
     * The storages that there are now, of all kinds. For a plugin that reaches the same places for agents too: what Loft
     * keeps is not for them. Ask at every call, as a person may have added one.
     */
    readonly places: Effect.Effect<ReadonlyArray<PluginPlace>>;
  }
>()("@loft/plugin/server/StorageKinds") {}
