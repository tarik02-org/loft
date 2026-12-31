import * as Schema from "effect/Schema";

import { Thing } from "./Permission.ts";
import { Holding } from "./Policy.ts";
import { ProjectId } from "./Project.ts";
import { ThreadId } from "./Thread.ts";

export const ByHandId = Schema.String.pipe(Schema.brand("ByHandId"));
export type ByHandId = typeof ByHandId.Type;

/** What a person said where Loft asked them, for more than that once. It is nearer than all that policies say. */
export const ByHand = Schema.Struct({
  id: ByHandId,
  thing: Thing,
  word: Schema.Literals(["allow", "never"]),
  place: Schema.Union([...Holding.members, Schema.TaggedStruct("Thread", { threadId: ThreadId })]),
  /** In milliseconds since the epoch, as `saidAt`; none if it is for good. */
  endsAt: Schema.NullOr(Schema.Finite),
  saidAt: Schema.Finite,
});
export type ByHand = typeof ByHand.Type;

/** For how long something is said that is said for more than this once. */
export const Lasting = Schema.Union([
  /** Until the turn of the call is over, whoever has a hand in it. */
  Schema.TaggedStruct("Turn", {}),
  /** `as` is what the person chose, for them to read. */
  Schema.TaggedStruct("Until", {
    endsAt: Schema.Finite,
    as: Schema.Literals(["today", "hour", "day", "week"]),
  }),
  Schema.TaggedStruct("Good", {}),
]);
export type Lasting = typeof Lasting.Type;

/** What a person says for more than this once, where Loft asks them. */
export const Longer = Schema.Struct({
  /** One of the `steps` of what was asked. */
  things: Schema.Array(Thing),
  /** As the thread that asks lies: only a project that it is in counts. Of no matter for a turn. */
  place: Schema.Union([
    Schema.TaggedStruct("Thread", {}),
    Schema.TaggedStruct("Project", { projectId: ProjectId }),
    Schema.TaggedStruct("Zone", {}),
    Schema.TaggedStruct("Everywhere", {}),
  ]),
  lasting: Lasting,
});
export type Longer = typeof Longer.Type;
