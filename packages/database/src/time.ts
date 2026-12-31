import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Statement from "effect/sql/Statement";

// A statement does not ask the database for the time. It gets that of `Clock`, so there is one clock for all of Loft, which
// a test can turn. Lint holds that. docs/internals/database.md tells the rest.

/** So far, in microseconds, a time may be ahead of its clock. Further ahead, the clock was set back. */
const AHEAD = 1_000_000;

/** The last time that each clock has given. A test has a clock of its own. */
const given = new WeakMap<Clock.Clock, number>();

/**
 * In microseconds, as the database keeps them. A clock counts milliseconds, and in a test it stands still. Rows are often
 * ordered by when they came, so whoever asks again within the same millisecond gets a microsecond more.
 */
const micros = Clock.clockWith((clock) =>
  Effect.sync(() => {
    const now = Math.floor(clock.currentTimeMillisUnsafe()) * 1000;
    const last = given.get(clock);
    const time = last === undefined || last < now || last - now > AHEAD ? now : last + 1;
    given.set(clock, time);
    return time;
  }),
);

const timestamp = (value: number | null, perSecond: number): Statement.Fragment =>
  Statement.fragment([
    Statement.literal("to_timestamp("),
    Statement.parameter(value),
    Statement.literal(`::float8 / ${perSecond})`),
  ]);

/**
 * The time now, for a statement: later than any that was asked for before. What belongs together, such as all that one
 * operation writes, gets one and the same.
 */
export const now: Effect.Effect<Statement.Fragment> = Effect.map(micros, (at) => timestamp(at, 1_000_000));

/** A time that the app has, in milliseconds, for a statement. */
export const timeOf = (at: number | null): Statement.Fragment => timestamp(at, 1000);

/**
 * The time of the database, as each statement begins. Only for what one server at a time holds: others look whether it
 * still does, and the clocks of two machines may differ. Such a column is set and compared by this alone. Whoever looks
 * for this name finds all of them.
 */
export const databaseNow: Statement.Fragment = Statement.fragment([Statement.literal("statement_timestamp()")]);
