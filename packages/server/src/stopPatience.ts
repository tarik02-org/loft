import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Scope from "effect/Scope";

/**
 * So long a server goes on with answers that another one has taken the place of. Nobody waits for it then, and an answer
 * that is cut off is paid for twice.
 */
export const BESIDE_ANOTHER = Duration.minutes(30);
/** Includes the last twenty seconds for HTTP answers. */
export const TO_CLOSE = Duration.seconds(30);
const LOOKS = Duration.seconds(1);

/**
 * Returns once a server that stops has waited for long enough: `BESIDE_ANOTHER` while there is another one, and `alone`
 * without, from when there was one last. `look` says whether there is, and is asked all the time.
 */
export const waitedEnough = Effect.fnUntraced(function* <R>(
  alone: Duration.Duration,
  look: Effect.Effect<boolean, never, R>,
) {
  const from = yield* Clock.currentTimeMillis;
  let seen = from;
  for (;;) {
    const isThere = yield* look;
    const now = yield* Clock.currentTimeMillis;
    seen = isThere ? now : seen;
    const until = isThere ? from + Duration.toMillis(BESIDE_ANOTHER) : seen + Duration.toMillis(alone);
    if (now >= until) {
      return;
    }
    yield* Effect.sleep(Duration.min(LOOKS, Duration.millis(until - now)));
  }
});

export const waitForRest = Effect.fnUntraced(function* <R>({
  alone,
  look,
  pause,
  sentAgain,
  exit,
  runtime,
}: {
  readonly alone: Duration.Duration;
  readonly look: Effect.Effect<boolean, never, R>;
  readonly pause: Effect.Effect<void>;
  readonly sentAgain: Effect.Effect<void>;
  readonly exit: Effect.Effect<void>;
  readonly runtime?: Scope.Scope | undefined;
}) {
  // Race the joins: even interrupting a session can wait for a stuck finalizer.
  const pausing = yield* Effect.forkScoped(pause);
  const waiting = yield* Effect.forkScoped(waitedEnough(alone, look));
  const hasRested = yield* Effect.raceAllFirst([
    Effect.as(Fiber.join(pausing), true),
    Effect.as(Fiber.join(waiting), false),
    Effect.as(sentAgain, false),
    Effect.as(Effect.sleep(Duration.max(alone, BESIDE_ANOTHER)), false),
  ]);
  // Outlive the closing layers, but never a successful handoff to another runner.
  const deadline = Effect.delay(exit, TO_CLOSE);
  yield* runtime === undefined ? Effect.forkDetach(deadline) : Effect.forkIn(deadline, runtime);
  if (!hasRested) {
    yield* Effect.logWarning("Loft waits no longer, and some agents are cut off in the middle of a step");
  }
}, Effect.scoped);
