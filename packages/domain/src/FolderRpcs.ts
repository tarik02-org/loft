import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { EnvironmentId, EnvironmentUnavailable } from "./Environment.ts";
import { NotFound } from "./error.ts";
import { ProjectId } from "./Project.ts";
import { AddFolder, FolderId, FolderProblem, KnownFolder, LookedInFolder, ProjectFolder } from "./ProjectFolder.ts";

const one = { folderId: FolderId };
const at = { environmentId: EnvironmentId };

export class FolderRpcs extends RpcGroup.make(
  /** Those in environments that are attached. */
  Rpc.make("list", { payload: { projectId: ProjectId }, success: Schema.Array(ProjectFolder) }),
  Rpc.make("add", {
    payload: { projectId: ProjectId, ...AddFolder.fields },
    success: ProjectFolder,
    error: Schema.Union([NotFound, FolderProblem, EnvironmentUnavailable]),
  }),
  /** Those of an environment that projects work in, the ones used last first. The environment is not asked. */
  Rpc.make("known", { payload: at, success: Schema.Array(KnownFolder), error: NotFound }),
  /** What is in a folder of an environment. None is woken for it. */
  Rpc.make("lookIn", {
    payload: { ...at, path: Schema.NonEmptyString },
    success: LookedInFolder,
    error: Schema.Union([NotFound, EnvironmentUnavailable]),
  }),
  /** Makes a folder in one that is there. */
  Rpc.make("make", {
    payload: { ...at, path: Schema.NonEmptyString },
    error: Schema.Union([NotFound, FolderProblem, EnvironmentUnavailable]),
  }),
  /** Has commands in its environment begin there. */
  Rpc.make("setMain", { payload: one, error: NotFound }),
  /** From the project: nothing happens to the files. Agents do not add it again. */
  Rpc.make("remove", { payload: one }),
).prefix("folders.") {}
