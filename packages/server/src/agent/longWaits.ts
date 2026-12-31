import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";

import type { HeldCall } from "./heldCall.ts";
import type { UnreadMessages } from "./unreadMessages.ts";

/** A little more than the ten minutes of a command that is silent, of which the agent is told more. */
const LONGEST = Duration.toMillis(Duration.sum(Duration.minutes(10), Duration.seconds(10)));
/** While something waits for the agent that is no person's word: an event, or what another agent says. */
export const WITH_NEWS = Duration.toMillis(Duration.minutes(2));
/** After a restart it takes a moment to know what came of a call meanwhile. */
const SETTLES = Duration.toMillis(Duration.seconds(10));

interface LongWaitsOptions {
  readonly unread: Pick<UnreadMessages, "newsSince">;
  /** Has the agent go on without all that it waits for: one leaving is enough for calls that go on beside each other. */
  readonly leaveAll: (why: "Message" | "Long") => Effect.Effect<void>;
}

/** Has an agent wait for no call for good. A command may print all the time, and never end. */
export const makeLongWaits = ({ unread, leaveAll }: LongWaitsOptions) => {
  /** Opened as something may have to be left sooner. */
  const sooner = Latch.makeUnsafe();
  return {
    lookAgain: Effect.sync(() => {
      sooner.openUnsafe();
    }),
    /** Until its agent does not wait for it any more. */
    watch: (one: HeldCall) =>
      Effect.gen(function* () {
        const settled = (yield* Clock.currentTimeMillis) + SETTLES;
        while (one.state._tag === "Awaited") {
          // Before anything is looked at, so that nothing is missed that comes meanwhile.
          yield* sooner.close;
          const now = yield* Clock.currentTimeMillis;
          const news = unread.newsSince();
          const long = Math.max(one.since + LONGEST, settled);
          const withNews = news === undefined ? Infinity : Math.max(one.since, news) + WITH_NEWS;
          // Waiting for a person, or for a machine that wakes, is no work of its own that takes long.
          const due = one.waits > 0 ? now + LONGEST : Math.min(long, withNews);
          if (due <= now) {
            yield* leaveAll(withNews < long ? "Message" : "Long");
            return;
          }
          yield* Effect.raceFirst(Effect.sleep(Duration.millis(due - now)), sooner.await);
        }
      }).pipe(Effect.raceFirst(Effect.exit(Deferred.await(one.answer))), Effect.asVoid),
  };
};
