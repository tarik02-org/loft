import type { McpProblem, McpServer } from "@loft/domain/McpServer";
import type { McpConnection } from "@loft/mcp/McpConnection";
import type { McpError } from "@loft/mcp/McpError";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";

import type { McpSeen } from "./McpRegistry.ts";

export interface McpKnown {
  /** What the server said last, also when that was long ago. The same object for as long as it says the same. */
  readonly seen: McpSeen | null;
  readonly problem: McpProblem | null;
  /** Set where nobody waits any longer for what it says, and it may still say it. */
  readonly isComing?: true;
}

/** What tools the servers have, as far as one can tell. */
export class McpTools extends Context.Service<
  McpTools,
  {
    /** Without asking the server. */
    readonly known: (server: McpServer) => Effect.Effect<McpKnown>;
    /**
     * Asks the server, and waits only so long, and less for one that was slow the last time. What it answers later is
     * known the next time.
     */
    readonly ask: (server: McpServer, patience: Duration.Input) => Effect.Effect<McpKnown>;
    /** Learns what tools it has from a connection to it that somebody else has open. */
    readonly hear: (server: McpServer, connection: McpConnection) => Effect.Effect<void, McpError>;
    /** Until a server that is asked now has answered, or cannot be reached. At once if nobody asks it. */
    readonly answered: (server: McpServer) => Effect.Effect<void>;
  }
>()("@loft/server/mcp/McpTools") {}
