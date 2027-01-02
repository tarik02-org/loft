import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";

/** How long a host is left alone that was asked too much, at least: twice as long each time that it still was. */
const REST = Duration.toMillis(Duration.minutes(1));
const LONGEST_REST = Duration.toMillis(Duration.minutes(30));

/** For how long an account is not asked anything, as its host was asked too much. All times are in milliseconds. */
export const Cooldown = Schema.Struct({
  /** Nothing where it was answered since. */
  restUntil: Schema.NullOr(Schema.Finite),
  /** How many there were with no answer between them. */
  restCount: Schema.Int,
  /** Until when its host takes no more of what it counts apart, by the names of that. */
  spent: Schema.Record(Schema.String, Schema.Finite),
});
export type Cooldown = typeof Cooldown.Type;

/** Until when it rests now, if it does. */
export const restAt = ({ restUntil }: Cooldown, now: number): number | undefined =>
  restUntil !== null && restUntil > now ? restUntil : undefined;

/** When it may be asked again that was refused now, where the host may have said how long to wait. */
export const restAfter = ({ restCount }: Cooldown, now: number, wait: number): number =>
  now + Math.max(wait, Math.min(REST * 2 ** restCount, LONGEST_REST));
