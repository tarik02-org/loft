import type * as Effect from "effect/Effect";

import type { McpError } from "./McpError.ts";

export type McpHeaders = { readonly [name: string]: string };

/** What a server is sent besides the protocol, such as a token. It goes to the server's own origin only. */
export interface McpAuthorization {
  /** Asked for each request. */
  readonly headers: Effect.Effect<McpHeaders, McpError>;
  /** Asked once for a request that was refused with these headers. It fails if only a person can help. */
  readonly renew?: (refused: McpHeaders) => Effect.Effect<McpHeaders, McpError>;
}
