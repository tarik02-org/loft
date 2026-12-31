import type { Question } from "@loft/engine/Tool";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Latch from "effect/Latch";

/** For as long a command may print nothing before its agent is told. */
const LONG_SILENCE = Duration.toMillis(Duration.minutes(10));
/** After so long it is looked whether it asks something. Who sits at the terminal may have answered by then. */
const MAY_ASK = Duration.toMillis(Duration.seconds(15));
/** For what a command printed while nobody followed it, as over a restart: that comes at once as it is reached. */
const CATCHES_UP = Duration.seconds(2);

interface SilenceOptions<E> {
  /** Whether it was started just now, and not before a restart. */
  readonly isNew: boolean;
  /** Once its terminal is followed again, or cannot be for now. */
  readonly reached: Effect.Effect<void>;
  /** Opened with all that it prints. */
  readonly news: Latch.Latch;
  /** When it printed last, or was asked for if it has not; nothing if that is not known. */
  readonly printedAt: Effect.Effect<number | undefined, E>;
  /** What it asks, if it can be seen to. Looked for once in each silence. */
  readonly asks: Effect.Effect<Question | undefined, E>;
  /** It has printed nothing since then, which is long, or asks something. To last until it prints again. */
  readonly silent: (since: number, question?: Question) => Effect.Effect<void>;
}

/** Tells of a command each time that it asks something, or has printed nothing for long. It never ends by itself. */
export const watchSilence = Effect.fnUntraced(function* <E>({
  isNew,
  reached,
  news,
  printedAt,
  asks,
  silent,
}: SilenceOptions<E>) {
  const from = yield* Clock.currentTimeMillis;
  yield* reached;
  yield* Effect.sleep(CATCHES_UP);
  /** Since when it was silent as it was looked at last. */
  let lookedAt: number | undefined;
  return yield* Effect.gen(function* () {
    // Before the time is asked for, so that nothing is missed that comes meanwhile.
    yield* news.close;
    const last = (yield* printedAt) ?? from;
    // How long its environment took to wake is not its silence.
    const since = isNew ? Math.max(from, last) : last;
    const quiet = (yield* Clock.currentTimeMillis) - since;
    if (lookedAt === since) {
      yield* quiet < LONG_SILENCE ? Effect.timeoutOption(news.await, LONG_SILENCE - quiet) : silent(since);
      return;
    }
    if (quiet < MAY_ASK) {
      // To the end, also if it prints meanwhile: one that prints all the time is looked at no more often.
      yield* Effect.sleep(MAY_ASK - quiet);
      return;
    }
    lookedAt = since;
    const question = yield* Effect.raceFirst(asks, Effect.as(news.await, undefined));
    yield* question === undefined ? Effect.void : silent(since, question);
  }).pipe(Effect.forever);
});
