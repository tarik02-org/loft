import type { ServerKey } from "@loft/domain/Secret";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

/** It was sealed with another key or for another place, or was changed since. */
export class SealBroken extends Schema.TaggedError<SealBroken>()("SealBroken", {}) {}

/** Seals what the database should not give away. The key is a file beside it, so a copy of the database is not enough. */
export class Secrets extends Context.Service<
  Secrets,
  {
    /** `place` names the row it is for: moved to another one, it does not open. */
    readonly seal: (secret: Redacted.Redacted, place: string) => Effect.Effect<Uint8Array>;
    /** The key's file as it is now: someone may have moved it since the server read it. */
    readonly file: Effect.Effect<Pick<ServerKey, "path" | "file" | "writtenAt">>;
    readonly open: (sealed: Uint8Array, place: string) => Effect.Effect<Redacted.Redacted, SealBroken>;
    /** The same for the same bytes, and nothing that somebody without the key could tell a known file by. */
    readonly fingerprint: (bytes: Uint8Array) => Effect.Effect<string>;
  }
>()("@loft/server/secrets/Secrets") {}
