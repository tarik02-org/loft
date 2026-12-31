import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { ProjectId } from "./Project.ts";
import { ProjectCommand } from "./ProjectCommand.ts";

export class ProjectCommandRpcs extends RpcGroup.make(
  /** Those in the folders of a project, as the files are now. No environment is woken for them. */
  Rpc.make("list", { payload: { projectId: ProjectId }, success: Schema.Array(ProjectCommand) }),
).prefix("projectCommands.") {}
