import type * as Effect from "effect/Effect";
import { useContext } from "react";

import { StoppedContext, useStart as useHostStart } from "../host/runtime.ts";
import { useGiven } from "../host/services.ts";
import { started } from "../host/started.ts";
import type { Anywhere } from "./services.ts";

/**
 * For what a person starts. It begins within the press, and goes on to its end wherever they are by then. Only that its
 * plugin stops ends it before. It cannot fail: `orTell` says what is told then.
 *
 *     start(tabs.open(LIST.at({})));
 *     start(clone.run(wanted).pipe(orTell("Couldn't clone it")));
 *
 * What is only for what is in sight is `useFork`, and what a form or a button shows by itself is `usePluginChange`.
 */
export function useStart(): (effect: Effect.Effect<unknown, never, Anywhere>) => void {
  const start = useHostStart();
  const given = useGiven();
  const stopped = useContext(StoppedContext);
  return (effect) => {
    start(given(started(effect, stopped)));
  };
}
export type Start = ReturnType<typeof useStart>;
