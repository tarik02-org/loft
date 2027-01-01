import { useFork } from "@loft/plugin/host/runtime";
import { Trouble } from "@loft/ui/Trouble";
import type { TroubleAction } from "@loft/ui/Trouble";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import { useEffectEvent } from "react";

import type { Problem } from "../src/ServerProblem.ts";
import { tell } from "./problems.ts";

const AGAIN_MILLISECONDS = 5000;

interface ProblemPageProps {
  readonly server: string;
  readonly problem: Problem;
  readonly onTryAgain: () => void;
  /** What else can be done. */
  readonly others: ReadonlyArray<TroubleAction>;
}

/** In place of an app that could not be opened. As the app does, it goes on by itself once the server is back. */
export function ProblemPage({ server, problem, onTryAgain, others }: ProblemPageProps) {
  const { kind, says, passes } = tell(problem, server);
  const tryAgain = useEffectEvent(onTryAgain);
  useFork(() => {
    if (!passes) {
      return undefined;
    }
    const retry = Effect.sync(() => tryAgain());
    return Effect.schedule(retry, Schedule.spaced(AGAIN_MILLISECONDS));
  }, [passes]);
  return (
    <Trouble
      isPage
      kind={kind}
      says={says}
      details={`${server}\n${problem.detail}`}
      actions={[{ name: "Try again", onAct: onTryAgain }, ...others]}
    />
  );
}
