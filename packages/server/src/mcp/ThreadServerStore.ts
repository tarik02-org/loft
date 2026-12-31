import type { Stored } from "@loft/database/Store";
import { CallId } from "@loft/domain/CallId";
import { McpAt, McpServerName } from "@loft/domain/McpServer";
import { CredentialRef } from "@loft/domain/Credential";
import { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

import { McpSeen } from "./McpRegistry.ts";

/** An MCP server that the agent of a thread has connected, for that thread alone. */
export const ThreadServer = Schema.Struct({
  threadId: ThreadId,
  name: McpServerName,
  at: McpAt,
  /** Sent with each request. A command has its credentials in variables. */
  credential: Schema.NullOr(CredentialRef),
  /** The call that has connected it last. */
  callId: CallId,
  /** What it said of itself last; none while it was not reached since it was connected. */
  seen: Schema.NullOr(Schema.fromJsonString(McpSeen)),
});
export type ThreadServer = typeof ThreadServer.Type;

/** The table `thread_mcp_servers`. They go with their thread. */
export class ThreadServerStore extends Context.Service<
  ThreadServerStore,
  {
    readonly all: Stored<ReadonlyArray<ThreadServer>>;
    readonly ofThread: (id: ThreadId) => Stored<ReadonlyArray<ThreadServer>>;
    /** In the place of the one that has its name there. */
    readonly put: (server: ThreadServer) => Stored<void>;
    /** Nothing for one that was connected anew since. */
    readonly see: (server: Pick<ThreadServer, "threadId" | "name" | "callId">, seen: McpSeen) => Stored<void>;
    readonly remove: (id: ThreadId, name: McpServerName) => Stored<void>;
  }
>()("@loft/server/mcp/ThreadServerStore") {}
