import type { Stored } from "@loft/database/Store";
import type { InstanceRef, Level } from "@loft/domain/Equipment";
import type { ProjectId } from "@loft/domain/Project";
import * as Context from "effect/Context";

/** What settings, projects, threads and people say of an instance, wherever it stands. They speak of it by its name. */
export class InstanceNames extends Context.Service<
  InstanceNames,
  {
    /** Has the settings of a project say how much of an instance is there, or those that hold everywhere. */
    readonly say: (projectId: ProjectId | null, ref: InstanceRef, level: Level) => Stored<void>;
    /** Forgets all that is said of an instance that is deleted, so that another one of its name starts anew. */
    readonly forget: (ref: InstanceRef) => Stored<void>;
    /** The same of a group that nothing is in any more. Only settings speak of those. */
    readonly forgetGroup: (key: string) => Stored<void>;
    /** Has all go on with an instance under its new name. */
    readonly rename: (from: InstanceRef, to: InstanceRef) => Stored<void>;
  }
>()("@loft/server/catalog/InstanceNames") {}
