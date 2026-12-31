import { Effort } from "@loft/domain/Model";
import { Chosen } from "@loft/domain/Profile";
import { TimeZoneName } from "@loft/domain/TimeZone";
import * as Schema from "effect/Schema";

/** How often Dream looks by itself for places where something has changed. */
export const DreamPlan = Schema.Struct({ every: Schema.Literals(["night", "week"]), timeZone: TimeZoneName });
export type DreamPlan = typeof DreamPlan.Type;

/** At which hour of the night. */
export const DREAM_HOUR = 3;

/** With what its agents work; without one it is as settings say. */
export const DreamWork = Schema.Struct({
  model: Chosen,
  /** Of a model; a profile has its own. */
  effort: Schema.NullOr(Effort),
});
export type DreamWork = typeof DreamWork.Type;

/** How Dream does in all places. */
export const Dreams = Schema.Struct({
  /** Nothing while it does not begin by itself. */
  plan: Schema.NullOr(DreamPlan),
  nextAt: Schema.NullOr(Schema.Finite),
  /** When it last went over all places, also if nothing had changed. */
  lastAt: Schema.NullOr(Schema.Finite),
  /** Places whose agents are at it. */
  working: Schema.Int,
  /** Those that follow. */
  waiting: Schema.Int,
  /** Why it did not begin in a place, such as a model that is turned off. */
  problem: Schema.NullOr(Schema.String),
});
export type Dreams = typeof Dreams.Type;
