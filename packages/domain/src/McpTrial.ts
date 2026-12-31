import * as Schema from "effect/Schema";

import { ServiceAddress, ServiceId } from "./Connection.ts";
import { CredentialRef } from "./Credential.ts";
import { McpAt, McpServerName, McpStatus } from "./McpServer.ts";

export const TryMcpServer = Schema.Struct({
  at: McpAt,
  /** What it is called, or will be. What it asked for while it was used counts too. */
  name: Schema.optionalKey(McpServerName),
  /** Signed in with this, which the server is told. Without it, as nobody. */
  credential: Schema.optionalKey(CredentialRef),
});
export type TryMcpServer = typeof TryMcpServer.Type;

/** What came of trying an address. */
export const McpTrial = Schema.Struct({
  ...McpStatus.fields,
  /** Given if one can sign in on a page: where, and whether it lets in only clients that a person registered there. */
  page: Schema.NullOr(Schema.Struct({ issuer: Schema.String, needsClient: Schema.Boolean })),
  /** The service whose page that is, if Loft signs in to it too: then it may take the accounts and apps there. */
  place: Schema.NullOr(Schema.Struct({ service: ServiceId, address: ServiceAddress })),
  /** What a sign-in has to reach, by its own word. */
  scopes: Schema.Array(Schema.String),
  /** What a client of its own has to be registered with. */
  redirectUrl: Schema.String,
});
export type McpTrial = typeof McpTrial.Type;
