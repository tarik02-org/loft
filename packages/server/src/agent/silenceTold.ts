import * as Duration from "effect/Duration";

/** An agent that waits for a silent command is told once more: two that stand still for good are nobody's decision. */
const ONCE_MORE_AFTER = Duration.toMillis(Duration.hours(1));

/** What an agent was told of a silent command. */
export interface Told {
  /** When it was for the first time, in milliseconds since the epoch. */
  readonly at: number;
  readonly times: number;
}

export interface Telling {
  /** Whether it is to be told now, for the first or the second time. */
  readonly nth: 1 | 2 | undefined;
  /** When there may be something to tell again, if the command is silent until then. */
  readonly next: number | undefined;
}

/** What is to be told now of a command that has printed nothing since then. */
export function tellingOf(told: Told | undefined, since: number, now: number): Telling {
  if (told === undefined) {
    return { nth: 1, next: now + ONCE_MORE_AFTER };
  }
  // It has printed since, and is silent anew: the agent knows that it may be.
  if (told.times > 1 || since > told.at) {
    return { nth: undefined, next: undefined };
  }
  const next = told.at + ONCE_MORE_AFTER;
  return now < next ? { nth: undefined, next } : { nth: 2, next: undefined };
}
