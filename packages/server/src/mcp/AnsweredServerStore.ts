import type { Stored } from "@loft/database/Store";
import { EnvironmentId } from "@loft/domain/Environment";
import { McpServerName } from "@loft/domain/McpServer";
import { ProjectId } from "@loft/domain/Project";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

/** What was said of a server that a file of a project names. */
export const AnsweredServer = Schema.Struct({
  projectId: ProjectId,
  environmentId: EnvironmentId,
  /** As a full path. */
  file: Schema.String,
  entry: Schema.String,
  /** Of what stood there then. */
  digest: Schema.String,
  /** What was made of it; none where a person does not want it. */
  server: Schema.NullOr(McpServerName),
});
export type AnsweredServer = typeof AnsweredServer.Type;

/** The table `answered_mcp_servers`. They go with their project, and with their environment. */
export class AnsweredServerStore extends Context.Service<
  AnsweredServerStore,
  {
    readonly all: Stored<ReadonlyArray<AnsweredServer>>;
    readonly ofProject: (id: ProjectId) => Stored<ReadonlyArray<AnsweredServer>>;
    /** In the place of what was said of the same one before. */
    readonly put: (answered: AnsweredServer) => Stored<void>;
  }
>()("@loft/server/mcp/AnsweredServerStore") {}
