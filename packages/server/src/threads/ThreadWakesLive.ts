import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ThreadWakes } from "./ThreadWakes.ts";
import type { AgentsRun } from "./ThreadWakes.ts";
import type { ThreadId } from "@loft/domain/Thread";

const makeThreadWakes = () => {
  let agents: AgentsRun | undefined;

  const wake = Effect.fnUntraced(function* (id: ThreadId) {
    return yield* Effect.suspend(() => agents?.wake(id) ?? Effect.void);
  });
  const stop = Effect.fnUntraced(function* (id: ThreadId) {
    return yield* Effect.suspend(() => agents?.stop(id) ?? Effect.void);
  });
  const stopAll = Effect.fnUntraced(function* (id: ThreadId) {
    return yield* Effect.suspend(() => agents?.stopAll(id) ?? Effect.void);
  });

  const serve = Effect.fnUntraced(function* (who: AgentsRun) {
    return yield* Effect.sync(() => {
      agents = who;
    });
  });

  return ThreadWakes.of({ wake, stop, stopAll, serve });
};

export const ThreadWakesLive = Layer.sync(ThreadWakes, makeThreadWakes);
