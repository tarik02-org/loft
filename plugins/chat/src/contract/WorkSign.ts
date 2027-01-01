import type { ChatError } from "effect/chat/ChatError";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { landing } from "./landing.ts";

/** What an agent is at, for people who wait for it. */
export interface AtWork {
  /** `running a command`, and nothing of what the command is: others may see it. None while it only thinks. */
  readonly step: string | undefined;
  /** What it has written so far of an answer to this place, as Markdown. */
  readonly answer: string | undefined;
}

/** How a service itself shows that somebody is at work, which leaves nothing behind. */
export interface WorkSign {
  /** Whether an answer grows in it. It is sent once then, as soon as it is whole. */
  readonly hasAnswer: boolean;
  /**
   * Shows it until it is interrupted. By then nothing of it is on its way any more. `canStop` is whether the person sees
   * it alone, for a service that has a button to stop.
   */
  readonly show: (now: Effect.Effect<AtWork>, options: { readonly canStop: boolean }) => Effect.Effect<never>;
}

const LONGEST_PAUSE = Duration.seconds(10);
/** So often in a row the service does not know this at all. */
const MOST_REFUSED = 5;

interface KeepSayingOptions<A> {
  readonly now: Effect.Effect<A>;
  readonly say: (what: A) => Effect.Effect<unknown, ChatError>;
  /** The least time between two. It is longer once the service says that it is too often. */
  readonly pace: Duration.Input;
  /** After this time the service has forgotten it, and is told again. */
  readonly lasts: Duration.Input;
}

/** Tells a service what is now, whenever that is something else, and again before the service forgets it. */
export const keepSaying = Effect.fnUntraced(function* <A>({
  now,
  say,
  pace,
  lasts,
}: KeepSayingOptions<A>): Effect.fn.Return<never> {
  let said: { readonly what: A; readonly at: number } | undefined;
  let pause = Duration.fromInputUnsafe(pace);
  let refused = 0;
  while (refused < MOST_REFUSED) {
    const what = yield* now;
    const at = yield* Clock.currentTimeMillis;
    let wait = pause;
    if (said?.what !== what || at - said.at >= Duration.toMillis(lasts)) {
      // It would land behind the answer otherwise.
      const error = yield* landing(say(what)).pipe(
        Effect.as(undefined),
        Effect.catchTag("ChatError", (failure: ChatError) => Effect.succeed(failure)),
      );
      if (error === undefined) {
        said = { what, at };
        refused = 0;
      } else {
        yield* Effect.logDebug("A chat does not show that an agent is at work", { error });
        refused = error.retry === "denied" ? refused + 1 : 0;
        pause = Duration.min(Duration.times(pause, 2), LONGEST_PAUSE);
        wait = Duration.max(pause, error.retryAfter ?? Duration.zero);
      }
    }
    yield* Effect.sleep(wait);
  }
  return yield* Effect.never;
});
