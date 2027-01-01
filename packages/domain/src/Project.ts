import * as Schema from "effect/Schema";

import { EnvironmentId } from "./Environment.ts";
import { EquipmentWord, InstanceRef } from "./Equipment.ts";
import { ProjectId } from "./ProjectId.ts";
import { PlaceSettings, Settings } from "./Settings.ts";
import { ZoneId } from "./Zone.ts";

export { ProjectId };

/** Where a new one goes, and the environments that its threads begin with. */
export const NewPlace = Schema.Struct({
  /** The one that it is inside of; none at the top. */
  parentId: Schema.NullOr(ProjectId),
  environmentIds: Schema.Array(EnvironmentId),
  /** For one at the top; without it, the usual one. */
  zoneId: Schema.optionalKey(ZoneId),
});
export type NewPlace = typeof NewPlace.Type;

/** A folder of an environment. */
export const FolderAt = Schema.Struct({ environmentId: EnvironmentId, path: Schema.NonEmptyString });
export type FolderAt = typeof FolderAt.Type;

/** What a new project begins with. */
export const Beginning = Schema.Struct({
  ...NewPlace.fields,
  /** Without it, it is called as its first thread. */
  name: Schema.optionalKey(Schema.NonEmptyString),
  /** What a person brought in, or sent away, before the first message; environments are said above. */
  equipment: Schema.optionalKey(Schema.Array(Schema.Struct({ ref: InstanceRef, isHere: Schema.Boolean }))),
  /** The main folder in each of the environments that a person has chosen one for. */
  folders: Schema.optionalKey(Schema.Array(FolderAt)),
});
export type Beginning = typeof Beginning.Type;

/**
 * Related work: threads with what they share. It comes with its first thread, and may be inside another one, from which
 * it has what is usual there: `docs/internals/projects.md`.
 */
export const Project = Schema.Struct({
  id: ProjectId,
  ...NewPlace.fields,
  name: Schema.String,
  /** Whether somebody gave it the name. Without that it is called as its first thread. */
  isNamed: Schema.Boolean,
  /** All of a tree have the same. */
  zoneId: ZoneId,
  /** What it says itself, for its threads and for all that is inside. */
  settings: Settings,
  /** What was brought in there and sent away. */
  equipment: Schema.Array(EquipmentWord),
  /** Its place among the pinned ones; none when it is not. */
  pin: Schema.NullOr(Schema.Int),
  /** Whether a person is done with it; none while its age decides. Writing there opens it again. */
  settled: Schema.NullOr(Schema.Boolean),
  /** Out of the way until then, in milliseconds since the epoch. It stays when the time has come, until somebody looks. */
  snoozedUntil: Schema.NullOr(Schema.Finite),
  /** When it was made, in milliseconds since the epoch. */
  createdAt: Schema.Finite,
  /** When a person last wrote there or inside; at first, when it was made. */
  touchedAt: Schema.Finite,
  /** When a person last wrote in the project itself or reopened it. What its work had come to before does not settle it. */
  reopenedAt: Schema.NullOr(Schema.Finite),
  /** Whether it stays until a person settles it. Of it alone, and not of what is inside. */
  settlesOnlyByHand: Schema.Boolean,
});
export type Project = typeof Project.Type;

/** One without a thread, to put others inside. */
export const NewProject = Schema.Struct({
  parentId: Schema.NullOr(ProjectId),
  name: Schema.NonEmptyString,
  /** Without it, that of its parent, or at the top the usual one. */
  zoneId: Schema.optionalKey(ZoneId),
  settings: PlaceSettings,
});
export type NewProject = typeof NewProject.Type;

/** What is left out stays as it is. */
export const UpdateProject = Schema.Struct({
  /** Without a name it is called as its first thread again. */
  name: Schema.optionalKey(Schema.NullOr(Schema.NonEmptyString)),
  pinned: Schema.optionalKey(Schema.Boolean),
  settled: Schema.optionalKey(Schema.Boolean),
  snoozedUntil: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  settlesOnlyByHand: Schema.optionalKey(Schema.Boolean),
});
export type UpdateProject = typeof UpdateProject.Type;

/** What a person changes of the environments of one. Those that nobody speaks of stay as they are. */
export const EquipProject = Schema.Struct({
  attach: Schema.optionalKey(Schema.Array(EnvironmentId)),
  detach: Schema.optionalKey(Schema.Array(EnvironmentId)),
});
export type EquipProject = typeof EquipProject.Type;

/** What becomes of those inside one that is deleted: they go with it, or up one place. */
export const Children = Schema.Literals(["remove", "keep"]);
export type Children = typeof Children.Type;

/** So many days one that was deleted can be restored. */
export const RESTORABLE_DAYS = 30;

/** One that was deleted and can still be restored, with those inside that were deleted with it. */
export const DeletedProject = Schema.Struct({
  id: ProjectId,
  name: Schema.String,
  /** How many went with it that were inside. */
  inside: Schema.Int,
  /** When it was deleted. */
  at: Schema.Finite,
  /** From when on it is gone for good. */
  until: Schema.Finite,
});
export type DeletedProject = typeof DeletedProject.Type;

/** Where its tabs are, in the web app's own format; `null` until something was arranged. */
export const Layout = Schema.Json;
export type Layout = typeof Layout.Type;
/**
 * One that is saved. The rest of it is the business of the app and of what draws the tabs there, but by `panels` the
 * server knows which tabs there are: without that all would count as closed, and what is kept for them would go.
 */
export const Arranged = Schema.StructWithRest(Schema.Struct({ panels: Schema.Record(Schema.String, Schema.Json) }), [
  Schema.Record(Schema.String, Schema.Json),
]);
export type Arranged = typeof Arranged.Type;
