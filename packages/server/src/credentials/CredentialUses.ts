import type { CredentialRef } from "@loft/domain/Credential";
import type { SecretId, SecretUse, UsedBy } from "@loft/domain/Secret";
import type * as Thread from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export interface Use {
  readonly by: UsedBy;
  /** What the environment, the server or the plugin is called, for people. */
  readonly at?: string;
  /** The thread it is for; none where the server uses it for itself. */
  readonly threadId?: Thread.ThreadId | undefined;
}

/** When secrets were used and by what, as far back as a person may want to look. Never what was done with them. */
export class CredentialUses extends Context.Service<
  CredentialUses,
  {
    /** A credential by its ref, or another secret by its ID. */
    readonly record: (secret: CredentialRef | SecretId, use: Use) => Effect.Effect<void>;
    /** Of each secret, the latest first. */
    readonly all: Effect.Effect<ReadonlyMap<string, ReadonlyArray<SecretUse>>>;
    readonly forget: (secret: CredentialRef | SecretId) => Effect.Effect<void>;
  }
>()("@loft/server/credentials/CredentialUses") {}
