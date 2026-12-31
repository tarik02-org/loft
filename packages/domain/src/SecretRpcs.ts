import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import { CredentialRef, StoreName } from "./Credential.ts";
import { CardCredentialNow, CardId } from "./CredentialCard.ts";
import { NotFound, Rejected } from "./error.ts";
import { SecretList, ServerKey, SessionNeeded } from "./Secret.ts";

/** All that is secret here, without the values. What is a credential is changed with `CredentialRpcs`. */
export class SecretRpcs extends RpcGroup.make(
  Rpc.make("list", { success: SecretList, error: SessionNeeded }),
  /** The code of a login that is good now, and for how many milliseconds; nothing if it has none. */
  Rpc.make("codeNow", {
    payload: { ref: CredentialRef },
    success: Schema.NullOr(Schema.Struct({ code: Schema.String, lasts: Schema.Finite })),
    error: Schema.Union([SessionNeeded, Rejected]),
  }),
  /** How the credentials are now that an agent has shown on a card, in the order there. */
  Rpc.make("card", {
    payload: { id: CardId },
    success: Schema.Array(CardCredentialNow),
    error: Schema.Union([SessionNeeded, NotFound]),
  }),
  /** Opens a place for passwords that a plugin brings. Agents that wait for it go on. */
  Rpc.make("unlock", {
    payload: {
      place: StoreName,
      password: Schema.RedactedFromValue(Schema.NonEmptyString),
      /** One of its `choices`. */
      choice: Schema.String,
    },
    error: Schema.Union([SessionNeeded, Rejected]),
  }),
  Rpc.make("serverKey", { success: ServerKey, error: SessionNeeded }),
  /** Has Loft answer HTTPS with another key of its own from now on. */
  Rpc.make("newTlsKey", { error: SessionNeeded }),
).prefix("secrets.") {}
