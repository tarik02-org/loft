import type { ThreadId } from "@loft/domain/Thread";
import { Person } from "@loft/plugin/server/Person";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { begun, NOWHERE, tellFrom } from "./telling.ts";

/** Finds the turn that a thread is in now. */
export const makeTurnNow = Effect.fn("makeTurnNow")(function* () {
  const { follow } = yield* Person;

  return Effect.fnUntraced(function* (id: ThreadId) {
    const { turn } = yield* follow(id, null).pipe(
      Stream.takeUntil(({ _tag }) => _tag === "State"),
      Stream.runFold(
        () => begun(null, null),
        (state, event) => tellFrom(state, event)[0],
      ),
    );
    return turn ?? NOWHERE;
  });
});
