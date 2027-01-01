import type { LocalServerStep } from "@loft/domain/LocalServer";
import { useFork, useStart } from "@loft/plugin/host/runtime";
import { Spinner } from "@loft/ui/spinner";
import * as Effect from "effect/Effect";
import { useState } from "react";

import { OpenLocal, ShowLocalLog } from "../src/contract.ts";
import type { Problem } from "../src/ServerProblem.ts";
import { ProblemPage } from "./ProblemPage.tsx";
import { askShell, hearLocalStep } from "./shell.ts";

const WORDS: Readonly<Record<LocalServerStep, string>> = {
  copying: "Copying Loft to this computer…",
  starting: "Starting Loft…",
  updating: "Updating Loft…",
};
const NO_ANSWER: Problem = { reason: "local", detail: "The app isn't responding" };

const openLocal = askShell(OpenLocal, null).pipe(Effect.catchTag("ShellSilent", () => Effect.succeed(NO_ANSWER)));

export function useShowLog() {
  const start = useStart();
  return {
    name: "Show log",
    onAct: () => {
      start(Effect.ignore(askShell(ShowLocalLog, null)));
    },
  };
}

interface LocalPageProps {
  /** What leads to another choice, by its name. */
  readonly leave: { readonly name: string; readonly onAct: () => void };
}

/** Has Loft run on this computer, and shows how that goes. Once it does, the shell closes this window. */
export function LocalPage({ leave }: LocalPageProps) {
  const [step, setStep] = useState<LocalServerStep>("starting");
  const [problem, setProblem] = useState<Problem | null>(null);
  const showLog = useShowLog();

  useFork(() => hearLocalStep(setStep), []);
  useFork(() => (problem === null ? Effect.map(openLocal, setProblem) : undefined), [problem]);

  return problem === null ? (
    <main className="grid min-h-svh content-center justify-items-center gap-4 p-6">
      <Spinner size="lg" tone="muted" />
      <p className="text-sm text-muted-foreground">{WORDS[step]}</p>
    </main>
  ) : (
    <ProblemPage
      server="This computer"
      problem={problem}
      onTryAgain={() => {
        setProblem(null);
        setStep("starting");
      }}
      others={[showLog, leave]}
    />
  );
}
