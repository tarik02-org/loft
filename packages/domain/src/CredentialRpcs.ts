import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { made } from "./newId.ts";
import { CredentialRef } from "./Credential.ts";
import { CredentialGrant } from "./CredentialGrant.ts";
import { CredentialHome, CredentialMove } from "./CredentialMove.ts";
import { NotFound, Rejected } from "./error.ts";
import { CreateCredential, Keychain, SaveCredential } from "./Keychain.ts";
import { ThreadId } from "./Thread.ts";
import { Zones } from "./Zones.ts";

const refused = Schema.Union([NotFound, Rejected]);

export class CredentialRpcs extends RpcGroup.make(
  Rpc.make("list", { success: Keychain }),
  Rpc.make("create", { payload: { ...made, ...CreateCredential.fields }, success: CredentialRef, error: refused }),
  Rpc.make("update", { payload: { ...made, ref: CredentialRef, ...SaveCredential.fields }, error: refused }),
  /** Refused while something holds it: `holdsIt` of a `SecretUser`. */
  Rpc.make("remove", { payload: { ref: CredentialRef }, error: refused }),
  Rpc.make("publicKey", { payload: { ref: CredentialRef }, success: Schema.String, error: refused }),
  /** Which were given to conversations, the last one first. */
  Rpc.make("given", { success: Schema.Array(CredentialGrant) }),
  /** Agents of the conversation ask again from then on. One that is only for it is gone. */
  Rpc.make("takeBack", { payload: { threadId: ThreadId, ref: CredentialRef }, error: refused }),
  /** Keeps one for good that is only for a conversation. */
  Rpc.make("keep", {
    payload: { ref: CredentialRef, description: Schema.String, zones: Zones },
    error: refused,
  }),
  /** What `move` would do, before anything is changed. */
  Rpc.make("tryMove", { payload: { ref: CredentialRef, to: CredentialHome }, success: CredentialMove, error: refused }),
  /** From a conversation or zones to a project, and back to zones. Answers with what it is called there. */
  Rpc.make("move", {
    payload: { ref: CredentialRef, to: CredentialHome, description: Schema.optionalKey(Schema.String) },
    success: CredentialRef,
    error: refused,
  }),
).prefix("credentials.") {}
