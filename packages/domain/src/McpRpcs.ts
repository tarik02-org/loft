import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { made } from "./newId.ts";
import { NotFound, Rejected } from "./error.ts";
import { CreateMcpServer, McpServer, McpServerName, McpStatus, SaveMcpServer } from "./McpServer.ts";
import { AnswerFoundServers, FoundMcpServer } from "./McpFile.ts";
import { ProjectId } from "./Project.ts";
import { McpTrial, TryMcpServer } from "./McpTrial.ts";

const one = { name: McpServerName };

/** Signing in to one is in `CookieApi`. */
export class McpRpcs extends RpcGroup.make(
  Rpc.make("list", { success: Schema.Array(McpServer) }),
  /** Finds out what an address needs, and keeps nothing. */
  Rpc.make("try", { payload: TryMcpServer, success: McpTrial, error: Schema.Union([NotFound, Rejected]) }),
  Rpc.make("create", {
    payload: { ...made, ...CreateMcpServer.fields },
    success: McpServer,
    error: Schema.Union([NotFound, Rejected]),
  }),
  Rpc.make("save", {
    payload: { ...one, ...SaveMcpServer.fields },
    success: McpServer,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** With its sign-in, and what the settings say of it. */
  Rpc.make("remove", { payload: one, error: Schema.Union([NotFound, Rejected]) }),
  /** Those that files in the folders of a project name. It starts and asks none of them. */
  Rpc.make("found", {
    payload: { projectId: ProjectId },
    success: Schema.Array(FoundMcpServer),
    error: NotFound,
  }),
  /** Adds some of these to the project, and remembers which ones are not wanted. */
  Rpc.make("answerFound", { payload: AnswerFoundServers, error: Schema.Union([NotFound, Rejected]) }),
  /** Asks the server. */
  Rpc.make("status", { payload: one, success: McpStatus, error: NotFound }),
).prefix("mcp.") {}
