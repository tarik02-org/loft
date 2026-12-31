import { ModelId } from "@loft/domain/Model";
import { ProjectId } from "@loft/domain/Project";
import { Spent } from "@loft/domain/Usage";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

export const DaySpent = Schema.Struct({
  /** In the time zone that was asked for: `2026-12-25`. */
  day: Schema.String,
  /** None for all that are neither inside of another nor have others inside. */
  projectId: Schema.NullOr(ProjectId),
  model: ModelId,
  ...Spent.fields,
});
export type DaySpent = typeof DaySpent.Type;

/** What the app asks. */
export class SpentRpcs extends RpcGroup.make(
  /** What was spent on each of the last days, today included. Threads that were deleted since count too. */
  Rpc.make("days", {
    payload: { days: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3660 })), timeZone: Schema.String },
    success: Schema.Array(DaySpent),
  }),
) {}
