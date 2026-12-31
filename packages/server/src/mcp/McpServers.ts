import type { NotFound } from "@loft/domain/error";
import type { McpServer, McpServerName } from "@loft/domain/McpServer";
import type * as Project from "@loft/domain/Project";
import type { McpConnection } from "@loft/mcp/McpConnection";
import type { McpError } from "@loft/mcp/McpError";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { Whose } from "../projects/Projects.ts";

/** The MCP servers a person added, and the server's own connections to them. */
export class McpServers extends Context.Service<
  McpServers,
  {
    readonly list: Effect.Effect<ReadonlyArray<McpServer>>;
    /** Whether a person has turned it off: then nobody reaches it, and what waits for it goes on waiting. */
    readonly isOff: (name: string) => Effect.Effect<boolean>;
    /** Those that a project has now, or one of its threads. One in an environment is there with that alone. */
    readonly usable: (id: Project.ProjectId, whose?: Whose) => Effect.Effect<ReadonlyArray<McpServer>, NotFound>;
    /** Those that they have or could take: what waits for one of the others is over. */
    readonly reachable: (id: Project.ProjectId, whose?: Whose) => Effect.Effect<ReadonlyArray<McpServer>, NotFound>;
    /**
     * A connection that all of the server's own work shares, such as listening for events or reading skills. It is
     * signed in, made anew after it broke, and answers no questions of a server of 2025: for the calls of a thread
     * there is another. It closes some time after the last scope that has it.
     */
    readonly connect: (name: McpServerName) => Effect.Effect<McpConnection, McpError | NotFound, Scope.Scope>;
    /** Has the next `connect` ask the server itself. Those who have the connection there is keep it. */
    readonly renew: (name: McpServerName) => Effect.Effect<void, NotFound>;
  }
>()("@loft/server/mcp/McpServers") {}
