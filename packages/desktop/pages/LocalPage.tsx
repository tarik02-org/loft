import type { LocalServerState } from "@loft/domain/LocalServer";
import { Button } from "@loft/ui/button";
import { Spinner } from "@loft/ui/spinner";
import { cn } from "@loft/ui/utils";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ArrowLeftIcon, TerminalIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { CancelLocal, LocalStep, OpenLocal, ShowLocalLog } from "../src/contract.ts";
import type { LocalProgressStep } from "../src/contract.ts";
import type { Problem } from "../src/ServerProblem.ts";
import { ProblemPage } from "./ProblemPage.tsx";
import { askShell } from "./shell.ts";
import { Stage } from "./Stage.tsx";

type ActiveStep = Exclude<LocalProgressStep, "ready">;

const titles: Record<ActiveStep, string> = {
  copying: "Install the local server",
  updating: "Update the local server",
  starting: "Start the server",
  signingIn: "Sign you in",
};

const NO_ANSWER: Problem = { reason: "local", detail: "The app isn't responding" };

const openLocal = (tell: (problem: Problem | null) => void) => {
  askShell(OpenLocal, null).pipe(
    Effect.catchTag("ShellSilent", () => Effect.succeed(NO_ANSWER)),
    Effect.map(tell),
    Effect.runFork,
  );
};

export const showLog = {
  name: "Show log",
  onAct: () => {
    Effect.runFork(Effect.ignore(askShell(ShowLocalLog, null)));
  },
};

const stepsFor = (first: ActiveStep, isFresh: boolean): ReadonlyArray<ActiveStep> => {
  if (first === "copying" || isFresh) {
    return ["copying", "starting", "signingIn"];
  }
  if (first === "updating") {
    return ["updating", "starting", "signingIn"];
  }
  return ["starting", "signingIn"];
};

const rangeFor = (steps: ReadonlyArray<ActiveStep>, index: number): readonly [number, number] => {
  const count = steps.length;
  const start = index === 0 ? 4 : Math.round((index / count) * 92);
  const end = index === count - 1 ? 96 : Math.round(((index + 1) / count) * 92);
  return [start, end];
};

function CheckMark() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="loft-check-draw size-3"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

interface LocalPageProps {
  /** Known state before starting, so a fresh install shows the copying step from frame 1. */
  readonly initialState?: LocalServerState["state"];
  /** What leads to another choice, by its name. */
  readonly leave: { readonly name: string; readonly onAct: () => void };
}

/** Has Loft run on this computer, and shows smooth stepped progress in the same window. */
export function LocalPage({ initialState = "none", leave }: LocalPageProps) {
  const isFresh = initialState === "none";
  const initialStep: ActiveStep = isFresh ? "copying" : "starting";
  const [steps, setSteps] = useState<ReadonlyArray<ActiveStep>>(() => stepsFor(initialStep, isFresh));
  const [step, setStep] = useState<ActiveStep>(initialStep);
  const [isReady, setIsReady] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [progress, setProgress] = useState(isFresh ? 4 : 8);
  const progressRef = useRef(progress);

  useEffect(() => {
    openLocal((result) => {
      if (result === null) {
        setIsReady(true);
      } else {
        setProblem(result);
      }
    });
  }, []);

  useEffect(
    () =>
      window.loftPages.heedLocalStep((told) => {
        Option.map(LocalStep.decode(told), (next) => {
          if (next === "ready") {
            setIsReady(true);
            return;
          }
          setSteps((before) => (before.includes(next) ? before : stepsFor(next, next === "copying")));
          setStep(next);
        });
      }),
    [],
  );

  const onLeave = () => {
    Effect.runFork(Effect.ignore(askShell(CancelLocal, null)));
    leave.onAct();
  };

  // Smoothly interpolate progress at 60fps within the active step band so discrete service events never feel abrupt.
  useEffect(() => {
    if (problem !== null) {
      return undefined;
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const index = Math.max(0, steps.indexOf(step));
    const [bandStart, bandEnd] = isReady ? [100, 100] : rangeFor(steps, index);

    if (reduced) {
      progressRef.current = isReady ? 100 : Math.max(progressRef.current, bandStart);
      setProgress(progressRef.current);
      return undefined;
    }

    let frame = 0;
    const tick = () => {
      const current = progressRef.current;
      const ceiling = isReady ? 100 : bandEnd;
      const floor = isReady ? 100 : bandStart;
      let next = current;
      if (current < floor) {
        next = current + Math.max(0.8, (floor - current) * 0.16);
      } else if (current < ceiling) {
        next = current + Math.max(isReady ? 1.5 : 0.08, (ceiling - current) * (isReady ? 0.22 : 0.024));
      }
      const clamped = Math.min(ceiling, next);
      progressRef.current = clamped;
      setProgress(clamped);
      if (clamped < ceiling - 0.15) {
        frame = window.requestAnimationFrame(tick);
      }
    };
    frame = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [step, steps, isReady, problem]);

  if (problem !== null) {
    return (
      <ProblemPage
        server="This computer"
        problem={problem}
        onTryAgain={() => {
          setProblem(null);
          setIsReady(false);
          setSteps(stepsFor(initialStep, isFresh));
          setStep(initialStep);
          progressRef.current = 4;
          setProgress(4);
          openLocal((result) => {
            if (result === null) {
              setIsReady(true);
            } else {
              setProblem(result);
            }
          });
        }}
        others={[showLog, leave]}
      />
    );
  }

  const activeIndex = Math.max(0, steps.indexOf(step));
  const heading = isReady
    ? "Loft is ready"
    : steps[0] === "copying"
      ? "Setting up Loft"
      : steps[0] === "updating"
        ? "Updating Loft"
        : "Starting Loft";

  return (
    <Stage title={heading}>
      <div className="-mt-3 grid gap-3">
        <div className="flex justify-between gap-2 text-sm text-muted-foreground">
          <span>This computer</span>
          <span className="tabular-nums">
            {isReady ? "Opening Loft…" : `Step ${activeIndex + 1} of ${steps.length}`}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label={heading}
          aria-valuenow={Math.round(progress)}
          aria-valuetext={isReady ? "Ready" : titles[step]}
          className="h-1 w-full overflow-hidden rounded-full bg-foreground/10"
        >
          <div
            className="loft-progress-shimmer relative h-full overflow-hidden rounded-full bg-primary"
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>

      <ol aria-label="Setup steps">
        {steps.map((id, index) => {
          const isDone = isReady || index < activeIndex;
          const isActive = !isReady && index === activeIndex;
          return (
            <li
              key={id}
              aria-current={isActive ? "step" : undefined}
              className="relative flex items-center gap-3 text-sm not-last:mb-6"
            >
              {index < steps.length - 1 && (
                <span
                  aria-hidden
                  className={cn(
                    "absolute start-[calc(--spacing(3)-0.5px)] top-full h-6 w-px transition-colors",
                    isDone ? "bg-primary/60" : "bg-border",
                  )}
                />
              )}
              <span
                aria-hidden
                className={cn(
                  "grid size-6 shrink-0 place-items-center rounded-full transition-colors",
                  isDone
                    ? "bg-primary text-primary-foreground"
                    : isActive
                      ? "bg-primary/10 text-primary"
                      : "border border-border",
                )}
              >
                {isDone ? (
                  <CheckMark />
                ) : isActive ? (
                  <Spinner size="sm" tone="current" />
                ) : (
                  <span className="size-1.5 rounded-full bg-border" />
                )}
              </span>
              <span className={cn("transition-colors", isActive ? "font-medium" : "text-muted-foreground")}>
                {titles[id]}
              </span>
            </li>
          );
        })}
      </ol>

      <footer className="flex items-center justify-between border-t border-border/60 pt-4">
        <Button variant="ghost-muted" className="-ms-3" onClick={onLeave}>
          <ArrowLeftIcon />
          {leave.name}
        </Button>
        <Button variant="ghost-muted" className="-me-3" onClick={showLog.onAct}>
          <TerminalIcon />
          Show log
        </Button>
      </footer>
    </Stage>
  );
}
