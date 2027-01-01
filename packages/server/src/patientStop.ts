import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import { AgentRunner } from "./agent/AgentRunner.ts";
import { hasAnother } from "./database/Database.ts";
import { Stopping } from "./site/Stopping.ts";
import { BESIDE_ANOTHER, waitForRest } from "./stopPatience.ts";

const SIGNALS = ["SIGINT", "SIGTERM"] as const;

/** Ctrl-C reaches a server more than once at the same moment: from the terminal, and from what runs its script. */
const SAME_MOMENT = Duration.seconds(1);

/**
 * So long a server goes on answering that has another one beside it. A proxy sends people to this one until it has asked
 * again how it is, and would find nobody.
 */
const UNTIL_NOTICED = Duration.seconds(10);
/** So long the database may take to say whether there is another server. */
const ANSWER = Duration.seconds(3);

const nextSignal = Effect.callback<void>((resume) => {
  const hear = () => {
    resume(Effect.void);
  };
  SIGNALS.forEach((signal) => process.once(signal, hear));
  return Effect.sync(() => {
    SIGNALS.forEach((signal) => process.removeListener(signal, hear));
  });
});

/** Whoever sends a signal again, after the first one has begun the end, does not want to wait. */
const sentAgain = Effect.andThen(Effect.sleep(SAME_MOMENT), nextSignal);

const isReplaced = hasAnother.pipe(
  // Without the database nobody can be served here, and nobody is known.
  Effect.timeout(ANSWER),
  Effect.orElseSucceed(() => false),
);

const noticed = isReplaced.pipe(
  Effect.flatMap((isThere) => (isThere ? Effect.sleep(UNTIL_NOTICED) : Effect.void)),
  Effect.raceFirst(sentAgain),
);

/**
 * Lets agents come to rest between two steps, for as long as `waitedEnough` has it. While another server is there, that
 * one gets the pages after `leadsAfter`, and at once each thread that nothing holds here.
 */
const rested = Effect.fnUntraced(function* (
  leadsAfter: Duration.Duration,
  exit: Effect.Effect<void>,
  runtime?: Scope.Scope,
) {
  const alone = yield* Config.Duration("LOFT_STOP_PATIENCE").pipe(Config.withDefault(Duration.minutes(1)));
  const runner = yield* AgentRunner;
  const stopping = yield* Stopping;
  let since: number | undefined;
  const look = Effect.gen(function* () {
    const isThere = yield* isReplaced;
    const now = yield* Clock.currentTimeMillis;
    since = isThere ? (since ?? now) : undefined;
    yield* stopping.lead(since !== undefined && now - since >= Duration.toMillis(leadsAfter));
    if (isThere) {
      yield* runner.giveCalls;
    }
    return isThere;
  });
  yield* waitForRest({
    alone: stopping.isReplaced() ? Duration.min(alone, BESIDE_ANOTHER) : alone,
    look,
    pause: runner.pause,
    sentAgain,
    exit,
    runtime,
  });
});

/** Has every agent come between two steps, and begins none here any more, as another server is there for that. */
export const atRest = Effect.fnUntraced(function* (exit: Effect.Effect<void>, runtime?: Scope.Scope) {
  yield* (yield* Stopping).giveOver;
  // It has this one's port already.
  yield* rested(Duration.zero, exit, runtime);
});

/**
 * The same as this server is told to stop, with another one there or not. It has to end before anything is closed: layers
 * close beside each other, and requests are answered meanwhile.
 */
export const patientStop = Effect.fnUntraced(function* (exit: Effect.Effect<void>, runtime?: Scope.Scope) {
  yield* (yield* Stopping).begin;
  yield* Effect.logInfo("Loft stops once no agent is in the middle of a step");
  yield* Effect.all([rested(UNTIL_NOTICED, exit, runtime), noticed], { concurrency: "unbounded", discard: true });
});
