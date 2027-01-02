import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { StartedRuns } from "./StartedRuns.ts";
import type { StartedRun } from "./StartedRuns.ts";

const keyOf = ({ threadId, address, repository, run }: StartedRun) =>
  [threadId, address, repository.toLowerCase(), run].join(" ");

/** `StartedRuns` in memory. */
export const StartedRunsTest = Layer.sync(StartedRuns, () => {
  const all = new Set<string>();

  return StartedRuns.of({
    add: (one) => Effect.sync(() => void all.add(keyOf(one))),
    has: (one) => Effect.sync(() => all.has(keyOf(one))),
  });
});
