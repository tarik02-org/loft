import * as Schema from "effect/Schema";

import { CredentialRef } from "./Credential.ts";
import { ThreadId } from "./Thread.ts";

/** That a person gave a credential to a conversation, whose agents are not asked about its use from then on. */
export const CredentialGrant = Schema.Struct({
  threadId: ThreadId,
  ref: CredentialRef,
  /** Milliseconds since the epoch. */
  givenAt: Schema.Finite,
});
export type CredentialGrant = typeof CredentialGrant.Type;
