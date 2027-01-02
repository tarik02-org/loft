import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as RcMap from "effect/RcMap";

/** A stop matters to runs and compactions already underway, even across a change of session. */
export const makeStopCounts = Effect.fn("makeStopCounts")(function* () {
  const counts = yield* RcMap.make({ lookup: (_id: ThreadId) => Effect.sync(() => ({ value: 0 })) });

  return {
    watch: (id: ThreadId) => Effect.map(RcMap.get(counts, id), (count) => () => count.value),
    stop: (id: ThreadId) =>
      Effect.scoped(
        Effect.map(RcMap.get(counts, id), (count) => {
          count.value += 1;
        }),
      ),
  };
});
