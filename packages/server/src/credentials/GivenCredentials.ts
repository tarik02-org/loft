import type { CredentialRef } from "@loft/domain/Credential";
import type { CredentialGrant } from "@loft/domain/CredentialGrant";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { MessageCredential, SentCredential } from "@loft/domain/MessageCredential";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import type { Zones } from "@loft/domain/Zones";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/**
 * Credentials that a person gave to a thread with a message. That is their leave to use one, there and in its subagents,
 * where a rule would have them asked. It is no leave to read the value, and a rule that denies the use still does.
 */
export class GivenCredentials extends Context.Service<
  GivenCredentials,
  {
    /**
     * Gives them to a thread, and keeps those that are new. Refuses what its zone does not have, and what a rule denies.
     * Within the transaction that writes the message.
     */
    readonly give: (
      thread: Pick<Thread, "id" | "projectId">,
      sent: ReadonlyArray<SentCredential>,
    ) => Effect.Effect<ReadonlyArray<MessageCredential>, NotFound | Rejected>;
    /** Those that a thread has, or one that it is a subagent of. */
    readonly here: (threadId: ThreadId) => Effect.Effect<ReadonlySet<CredentialRef>>;
    /** The thread, and all that it was begun from: what is only for one of them is there too, and is no leave. */
    readonly line: (threadId: ThreadId) => Effect.Effect<ReadonlySet<ThreadId>>;
    readonly all: Effect.Effect<ReadonlyArray<CredentialGrant>>;
    /** Agents ask again from then on. One that is only for the thread is gone. */
    readonly takeBack: (threadId: ThreadId, ref: CredentialRef) => Effect.Effect<void, NotFound | Rejected>;
    /** Has the keychain keep one that was only for a thread. */
    readonly keep: (
      ref: CredentialRef,
      kept: { readonly description: string; readonly zones: Zones },
    ) => Effect.Effect<void, NotFound | Rejected>;
  }
>()("@loft/server/credentials/GivenCredentials") {}
