import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import { useState } from "react";

import { useRuntime } from "@loft/plugin/host/runtime";
import { useGiven } from "@loft/plugin/host/services";
import type { Offered } from "#/components/addTab/choices.ts";

interface RunningOptions {
  /** While something that takes a while is on its way, nothing else is opened. */
  readonly isStarting: boolean;
  readonly onDone: () => void;
  readonly onProblem?: () => void;
}

/** Opens what was chosen, and says why that did not work. */
export function useRunning({ isStarting, onDone, onProblem }: RunningOptions) {
  const runtime = useRuntime();
  const given = useGiven();
  const [problem, setProblem] = useState<Error>();
  return {
    problem,
    run: (chosen: Offered["run"]) => {
      if (isStarting) {
        return;
      }
      // A tab that comes up takes the focus only from what is no field.
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      runtime.runFork(
        given(chosen).pipe(
          Effect.matchCause({
            onSuccess: onDone,
            onFailure: (cause) => {
              const error = Cause.squash(cause);
              setProblem(error instanceof Error ? error : new Error("Couldn't open the tab"));
              onProblem?.();
            },
          }),
        ),
      );
    },
  };
}
