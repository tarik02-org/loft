import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

interface Looking<E, R, R2> {
  /** Does what there is to do, and answers how long to wait at most until the next one. */
  readonly round: Effect.Effect<Duration.Input, E, R>;
  /** Ends the wait before that. */
  readonly news: Effect.Effect<unknown, never, R2>;
  /** What did not happen when a round broke, for the log. */
  readonly broken: string;
  /** How long to wait then. */
  readonly afterBroken: Duration.Input;
}

/** What a server does again and again as long as it runs. A round that breaks does not end it. */
export const keepLooking = <E, R, R2>({ round, news, broken, afterBroken }: Looking<E, R, R2>) =>
  round.pipe(
    Effect.catchDefect((defect) => Effect.as(Effect.logError(broken, { defect }), afterBroken)),
    Effect.flatMap((most) => Effect.timeoutOption(news, most)),
    Effect.forever,
  );
