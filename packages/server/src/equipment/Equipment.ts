import type { EquipmentWord, InstanceRef, Level } from "@loft/domain/Equipment";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { Instance, Placed } from "@loft/domain/Instance";
import type { PluginId } from "@loft/domain/Plugin";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Whose } from "../projects/Projects.ts";

export interface PlacedEquipment extends Placed {
  readonly plugin?: PluginId | undefined;
}

/** What threads can work with, and what of it each project and each thread has: `docs/internals/equipment.md`. */
export class Equipment extends Context.Service<
  Equipment,
  {
    readonly list: Effect.Effect<ReadonlyArray<Instance>>;
    /** Without what is outside of its zones, which nobody there is to hear of. */
    readonly of: (id: ProjectId, whose?: Whose) => Effect.Effect<ReadonlyArray<PlacedEquipment>, NotFound>;
    /** The environments that a new project inside this one begins with, as they are On there. */
    readonly atFirst: (parentId: ProjectId) => Effect.Effect<ReadonlyArray<EnvironmentId>, NotFound>;
    /** For all threads of the project, or for one with its subagents. */
    readonly bring: (
      id: ProjectId,
      ref: InstanceRef,
      by: EquipmentWord["by"],
      threadId?: ThreadId,
    ) => Effect.Effect<void, NotFound | Rejected>;
    readonly sendAway: (id: ProjectId, ref: InstanceRef, threadId?: ThreadId) => Effect.Effect<void, NotFound>;
    /** Has all threads of the project have what one of them has. */
    readonly share: (id: ProjectId, ref: InstanceRef, threadId: ThreadId) => Effect.Effect<void, NotFound | Rejected>;
    readonly rename: (ref: InstanceRef, name: string) => Effect.Effect<InstanceRef, NotFound | Rejected>;
    /** Says its level in the settings there, for all that is inside too. */
    readonly say: (id: ProjectId, ref: InstanceRef, level: Level) => Effect.Effect<void>;
    /** What people have brought in by hand so often in it and beside it that they may want it On in its parent. */
    readonly offer: (id: ProjectId) => Effect.Effect<InstanceRef | null, NotFound>;
    /** It is not offered for all inside again. */
    readonly decline: (id: ProjectId, ref: InstanceRef) => Effect.Effect<void, NotFound>;
  }
>()("@loft/server/equipment/Equipment") {}
