import type { CallId } from "@loft/domain/CallId";
import type { CredentialRef } from "@loft/domain/Credential";
import type { KeyUse } from "@loft/domain/KeyUse";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** What a command of an agent wants to have signed. */
export interface KeyWish {
  readonly threadId: ThreadId;
  readonly callId: CallId;
  readonly ref: CredentialRef;
  readonly use: KeyUse;
  /** The environment where it runs. */
  readonly at: string;
  readonly command: string;
}

/** Whether it may be. If not, what the agent is told of it. */
export type KeyLeave = { readonly isAllowed: true } | { readonly isAllowed: false; readonly why: string };

/**
 * Between commands, which find out what their keys are to sign only as they run, and whoever knows the rules and can ask
 * the person. That is above them, so it says here how it decides.
 */
export class KeyLeaves extends Context.Service<
  KeyLeaves,
  {
    /** However long that takes. Until somebody decides here, it waits. */
    readonly ask: (wish: KeyWish) => Effect.Effect<KeyLeave>;
    readonly decideBy: (decide: (wish: KeyWish) => Effect.Effect<KeyLeave>) => Effect.Effect<void>;
  }
>()("@loft/server/credentials/KeyLeaves") {}
