import * as Schema from "effect/Schema";

import { CredentialKind, CredentialRef } from "./Credential.ts";

// Credentials that an agent shows the person. A thread has only their names: how each is now is asked for by itself, and
// a value only as the person presses for it.

export const CardId = Schema.String.pipe(Schema.brand("CardId"));
export type CardId = typeof CardId.Type;

export const CardCredential = Schema.Struct({
  ref: CredentialRef,
  kind: CredentialKind,
  /** What the agent says it is for. */
  note: Schema.optionalKey(Schema.String),
});
export type CardCredential = typeof CardCredential.Type;

/** As a thread has it, with the result of the call that showed it. */
export const CredentialCard = Schema.Struct({
  id: CardId,
  credentials: Schema.Array(CardCredential),
});
export type CredentialCard = typeof CredentialCard.Type;

/** How one of a card is now. */
export const CardCredentialNow = Schema.Struct({
  ref: CredentialRef,
  /** With `gone` there is none of this name, or another one that got it since. */
  state: Schema.Literals(["here", "gone"]),
  /** Who keeps it, if that is not Loft. */
  keptIn: Schema.optionalKey(Schema.String),
  /** Set where it has another value than when it was shown: since when, in milliseconds since the epoch. */
  changedAt: Schema.optionalKey(Schema.Finite),
  username: Schema.optionalKey(Schema.String),
  /** Whether there is something hidden that can be had: a key has none, and neither has a login with a passkey alone. */
  hasValue: Schema.Boolean,
  hasCode: Schema.Boolean,
  publicKey: Schema.optionalKey(Schema.String),
  /** It is only for the conversation, and gone with it. */
  isOfThread: Schema.optionalKey(Schema.Literal(true)),
  /** Why it does not open. */
  problem: Schema.optionalKey(Schema.String),
});
export type CardCredentialNow = typeof CardCredentialNow.Type;
