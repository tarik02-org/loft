import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

/**
 * So long a server goes on with answers that another one has taken the place of. Nobody waits for it then, and an answer
 * that is cut off is paid for twice.
 */
const BESIDE_ANOTHER = Duration.minutes(30);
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
