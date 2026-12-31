import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { InstanceRef } from "./Equipment.ts";
import { NotFound, Rejected } from "./error.ts";
import { Instance } from "./Instance.ts";
import { ProjectId } from "./Project.ts";
import { ThreadId } from "./Thread.ts";

const inProject = { projectId: ProjectId, ref: InstanceRef };
/** Of one thread with its subagents, or without it of all that the project has. */
const inThread = { ...inProject, threadId: Schema.optionalKey(ThreadId) };
const error = Schema.Union([NotFound, Rejected]);

/** What threads can work with. The level of each is in the settings, and what is here is said by the project and the thread. */
export class EquipmentRpcs extends RpcGroup.make(
  Rpc.make("list", { success: Schema.Array(Instance) }),
  /** From the next message on. */
  Rpc.make("bring", { payload: inThread, error }),
  Rpc.make("sendAway", { payload: inThread, error }),
  /** Has all threads of the project have what one has. */
  Rpc.make("share", { payload: { ...inProject, threadId: ThreadId }, error }),
  /** Settings and projects go on with the new name. */
  Rpc.make("rename", { payload: { ref: InstanceRef, name: Schema.NonEmptyString }, success: InstanceRef, error }),
  /** What people brought in by hand so often beside it that they may want it On in what all of them are inside of. */
  Rpc.make("offer", { payload: { projectId: ProjectId }, success: Schema.NullOr(InstanceRef), error: NotFound }),
  /** Has it On there, or does not offer that again. */
  Rpc.make("answerOffer", {
    payload: { projectId: ProjectId, ref: InstanceRef, keep: Schema.Boolean },
    error: NotFound,
  }),
).prefix("equipment.") {}
