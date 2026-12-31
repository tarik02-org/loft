import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { made } from "./newId.ts";
import { NotFound, Rejected } from "./error.ts";
import { SettingsChange } from "./SettingsChange.ts";
import {
  Arranged,
  Children,
  DeletedProject,
  EquipProject,
  Layout,
  NewProject,
  UpdateProject,
  Project,
  ProjectId,
} from "./Project.ts";
import { KeptFor, MovePreview } from "./ProjectMove.ts";
import { Outcome } from "./ProjectOutcome.ts";
import { ZoneId } from "./Zone.ts";

const one = { projectId: ProjectId };
const error = Schema.Union([NotFound, Rejected]);

export class ProjectRpcs extends RpcGroup.make(
  Rpc.make("list", { success: Schema.Array(Project) }),
  /** These alone, as `changes.watch` names them. Those that are gone are left out. */
  Rpc.make("some", { payload: { projectIds: Schema.Array(ProjectId) }, success: Schema.Array(Project) }),
  /** What plugins know of the work of projects: whether it is done, or not yet. */
  Rpc.make("outcomes", { success: Schema.Array(Outcome) }),
  /** One without threads, to put others inside. All others come with a prompt: `threads.start`. */
  Rpc.make("create", { payload: { ...made, ...NewProject.fields }, success: Project, error }),
  Rpc.make("update", { payload: { ...one, ...UpdateProject.fields }, success: Project, error: NotFound }),
  /** Changes what it says for itself and for all inside, from their next message on. */
  Rpc.make("configure", {
    payload: { ...one, settings: SettingsChange },
    success: Project,
    error,
  }),
  /**
   * Into another one, or to the top, with all that is inside. With a `name` it goes into a new one that is called so and
   * is made there.
   */
  Rpc.make("move", {
    payload: {
      ...made,
      ...one,
      parentId: Schema.NullOr(ProjectId),
      name: Schema.optionalKey(Schema.NonEmptyString),
    },
    success: Project,
    error,
  }),
  /** What that would change, and why it cannot be. Nothing is done. */
  Rpc.make("previewMove", {
    payload: { ...one, parentId: Schema.NullOr(ProjectId) },
    success: MovePreview,
    error: NotFound,
  }),
  /** What is kept for these, and gone with them. */
  Rpc.make("kept", { payload: { projectIds: Schema.Array(ProjectId) }, success: Schema.Array(KeptFor) }),
  /** Takes a tree, by the one at its top, to a zone. */
  Rpc.make("enter", { payload: { ...one, zoneId: ZoneId }, success: Project, error }),
  /** These are pinned, in this order, and no others. */
  Rpc.make("pin", { payload: { projectIds: Schema.Array(ProjectId) } }),
  /**
   * Has nobody see it any more, or anything of it, and ends what runs there. It can be restored for a while. If others
   * are inside, it has to be said what becomes of them.
   */
  Rpc.make("remove", { payload: { ...one, children: Schema.optionalKey(Children) }, error: Rejected }),
  /** Those that can be restored, the last one to be deleted first. */
  Rpc.make("deleted", { success: Schema.Array(DeletedProject) }),
  /** The one of these that an old link leads into, by the ID of a project or of a thread. */
  Rpc.make("deletedWith", { payload: { id: Schema.String }, success: Schema.NullOr(DeletedProject) }),
  /** With all that there was, and with those inside that were deleted with it. */
  Rpc.make("restore", { payload: one, success: Project, error: NotFound }),
  /** With all of its threads, terminals and files, before its time is over. */
  Rpc.make("removeForGood", { payload: one }),
  /** Attaches environments there, and detaches others. */
  Rpc.make("equip", { payload: { ...one, ...EquipProject.fields }, success: Project, error }),
  Rpc.make("layout", { payload: one, success: Layout, error: NotFound }),
  Rpc.make("saveLayout", { payload: { ...one, layout: Arranged }, error: NotFound }),
).prefix("projects.") {}
