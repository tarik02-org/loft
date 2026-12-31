import type { Rest } from "@loft/plugin/server/Rests";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { FROM, fromIn, WHEN, whenIn } from "../Compaction.ts";
import { pays } from "./pays.ts";

/** Before the end of the cache, in milliseconds: the model has to be asked by then, and a clock may be wrong. */
const BEFORE = 60_000;
/** Later than that it may be over before the model reads anything. */
const TOO_LATE = 15_000;
/** So often the time is looked at, in milliseconds. */
const LOOK = 60_000;

/** Sums a thread up shortly before its provider forgets it, if it still rests and that pays. */
export const beforeCacheEnds = Effect.fn("Compaction.beforeCacheEnds")(function* ({
  thread,
  size,
  price,
  keptUntil,
  option,
  sumUp,
}: Rest) {
  const isWanted = Effect.gen(function* () {
    return whenIn(yield* option(WHEN)) === "before-the-end" && size >= fromIn(yield* option(FROM));
  });
  if (price === null || !pays(size, price) || !(yield* isWanted)) {
    return;
  }
  const timeLeft = Effect.map(Clock.currentTimeMillis, (now) => keptUntil - now);
  let left = yield* timeLeft;
  if (left < TOO_LATE) {
    return;
  }
  // A pause counts only the time in which the computer is awake, so what time it is has to be asked again and again.
  while (left > BEFORE) {
    yield* Effect.sleep(Math.min(left - BEFORE, LOOK));
    left = yield* timeLeft;
  }
  // A person may have turned it off meanwhile, as an hour is long.
  if (!(yield* isWanted)) {
    return;
  }
  if (left < TOO_LATE) {
    // `onReturn` has it done, if the person comes back.
    yield* Effect.logInfo("A thread was not compacted while it rested: the time for it passed as the computer slept", {
      threadId: thread.id,
      tokens: size,
    });
    return;
  }
  yield* sumUp;
});
