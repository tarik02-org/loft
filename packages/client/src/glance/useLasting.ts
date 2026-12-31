import { useFork } from "@loft/plugin/client/effects";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { useState } from "react";

import type { RunningCommand } from "#/thread/running.ts";

/** What is over sooner is not shown: most commands are, and the block would come and go with each. */
const WORTH_TELLING = 2000;

/** Those that have run for a while. */
export function useLasting(commands: ReadonlyArray<RunningCommand>): ReadonlyArray<RunningCommand> {
  const [now, setNow] = useState(() => Date.now());
  const next = Math.min(...commands.map(({ since }) => since + WORTH_TELLING).filter((at) => at > now));
  useFork(
    () =>
      next === Infinity
        ? undefined
        : Effect.flatMap(Clock.currentTimeMillis, (at) => Effect.sleep(Math.max(0, next - at) + 50)).pipe(
            Effect.andThen(Clock.currentTimeMillis),
            Effect.map(setNow),
          ),
    [next],
  );
  return commands.filter(({ since }) => since + WORTH_TELLING <= now);
}
