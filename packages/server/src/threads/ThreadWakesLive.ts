import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ThreadWakes } from "./ThreadWakes.ts";
import type { AgentsRun } from "./ThreadWakes.ts";

const makeThreadWakes = () => {
  let agents: AgentsRun | undefined;
  return ThreadWakes.of({
    wake: (id) => Effect.suspend(() => agents?.wake(id) ?? Effect.void),
    stop: (id) => Effect.suspend(() => agents?.stop(id) ?? Effect.void),
    stopAll: (id) => Effect.suspend(() => agents?.stopAll(id) ?? Effect.void),
    serve: (who) =>
      Effect.sync(() => {
        agents = who;
      }),
  });
};

export const ThreadWakesLive = Layer.sync(ThreadWakes, makeThreadWakes);
