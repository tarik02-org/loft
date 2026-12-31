import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { made } from "./newId.ts";
import { ChangeOAuthApp, Connect, Connections, NewOAuthApp, OAuthAppId, OtherService, Service } from "./Connection.ts";
import { CredentialRef } from "./Credential.ts";
import { NotFound, Rejected } from "./error.ts";

/** Signing in to a service on its page starts in `CookieApi`. */
export class ConnectionRpcs extends RpcGroup.make(
  /** What one can sign in to and is signed in to. */
  Rpc.make("list", { success: Connections }),
  Rpc.make("connect", {
    payload: { ...made, ...Connect.fields },
    success: CredentialRef,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** A person has registered it at the service. Nothing is asked of the service for it. */
  Rpc.make("createApp", {
    payload: { ...made, ...NewOAuthApp.fields },
    success: OAuthAppId,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** Describes one that no plugin knows, for apps there. What is said last of the same two addresses counts. */
  Rpc.make("saveService", { payload: OtherService, success: Service, error: Rejected }),
  Rpc.make("changeApp", { payload: ChangeOAuthApp, error: Schema.Union([NotFound, Rejected]) }),
  /** Who signed in by it stays signed in until the token ends, and is not renewed. */
  Rpc.make("removeApp", { payload: { id: OAuthAppId } }),
).prefix("connections.") {}
