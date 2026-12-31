import type { CredentialRef } from "@loft/domain/Credential";
import type { CredentialGrant } from "@loft/domain/CredentialGrant";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** The table `thread_credentials`: which thread was given which credential. It decides nothing. */
export class GivenStore extends Context.Service<
  GivenStore,
  {
    /** Once, however often it is given. */
    readonly add: (threadId: ThreadId, ref: CredentialRef) => Effect.Effect<void>;
    /** What a thread was given, and all that it was begun from. */
    readonly here: (threadId: ThreadId) => Effect.Effect<ReadonlySet<CredentialRef>>;
    /** The thread, and all that it was begun from. */
    readonly line: (threadId: ThreadId) => Effect.Effect<ReadonlySet<ThreadId>>;
    /** The last one first. */
    readonly all: Effect.Effect<ReadonlyArray<CredentialGrant>>;
    readonly remove: (threadId: ThreadId, ref: CredentialRef) => Effect.Effect<void>;
  }
>()("@loft/server/credentials/GivenStore") {}
