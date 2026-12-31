import type { LocalServerState } from "@loft/domain/LocalServer";
import { Button } from "@loft/ui/button";
import { Spinner } from "@loft/ui/spinner";
import { cn } from "@loft/ui/utils";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { LaptopIcon, TerminalIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { CancelLocal, LocalStep, OpenLocal, ShowLocalLog } from "../src/contract.ts";
import type { LocalProgressStep } from "../src/contract.ts";
import type { Problem } from "../src/ServerProblem.ts";
import { ProblemPage } from "./ProblemPage.tsx";
import { askShell } from "./shell.ts";

type ActiveStep = Exclude<LocalProgressStep, "ready">;

interface StepCopy {
  readonly title: string;
  readonly detail: string;
}

const COPY: Readonly<Record<ActiveStep, StepCopy>> = {
  copying: {
    title: "Copying Loft to this computer",
    detail: "Installing the local server and background service for your user.",
  },
  updating: {
    title: "Updating Loft on this computer",
    detail: "Replacing the local server with the version bundled in this app.",
  },
  starting: {
    title: "Starting local server",
    detail: "Booting Loft on this computer and verifying its local TLS certificate.",
  },
  signingIn: {
    title: "Signing you in",
    detail: "Exchanging a local user-only secret for an authenticated session.",
  },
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

function CheckMark({ className }: { readonly className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("loft-check-draw size-3", className)}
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
    ? "Loft is ready on this computer"
    : steps[0] === "copying"
      ? "Setting up This computer"
      : steps[0] === "updating"
        ? "Updating This computer"
        : "Starting This computer";

  return (
    <main className="relative grid min-h-svh content-center justify-items-center p-6 pt-12">
      <div aria-hidden className="loft-drag-bar fixed inset-x-0 top-0 h-9" />
      <section className="loft-stage-enter grid w-full max-w-md gap-5 rounded-xl border bg-card p-6 shadow-sm">
        <header className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div
              className={cn(
                "flex size-9 shrink-0 items-center justify-center rounded-lg border transition-colors duration-200",
                isReady ? "border-success/30 bg-success/15 text-success" : "border-border bg-muted/60 text-foreground",
              )}
            >
              {isReady ? <CheckMark className="size-4" /> : <LaptopIcon aria-hidden className="size-4.5" />}
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold tracking-tight">{heading}</h1>
              <p className="truncate text-xs text-muted-foreground">
                {isReady ? "Opening Loft in this window…" : "Runs as a background service for your user"}
              </p>
            </div>
          </div>
          <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">{Math.round(progress)}%</span>
        </header>

        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress)}
          aria-label={heading}
          className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
        >
          <div
            className={cn(
              "relative h-full rounded-full transition-colors duration-200",
              isReady ? "bg-success" : "loft-progress-shimmer bg-primary",
            )}
            style={{ width: `${progress.toFixed(1)}%` }}
          />
        </div>

        <ol className="grid gap-0" aria-label="Setup steps">
          {steps.map((id, index) => {
            const isDone = isReady || index < activeIndex;
            const isActive = !isReady && index === activeIndex;
            const isLast = index === steps.length - 1;
            const { title, detail } = COPY[id];
            return (
              <li key={id} className={cn("relative flex gap-3", !isLast && "pb-4")}>
                {!isLast && (
                  <span
                    aria-hidden
                    className={cn(
                      "absolute top-6 bottom-0.5 left-[10px] w-0.5 transition-colors duration-300",
                      isDone ? "bg-success" : "bg-border",
                    )}
                  />
                )}
                <span
                  aria-hidden
                  className={cn(
                    "z-1 flex size-5.5 shrink-0 items-center justify-center rounded-full border transition-all duration-200",
                    isDone
                      ? "border-success bg-success text-primary-foreground"
                      : isActive
                        ? "border-primary bg-card ring-4 ring-primary/10"
                        : "border-border bg-card",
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
                <div className="min-w-0 flex-1 pt-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={cn(
                        "text-sm font-medium transition-colors duration-200",
                        isDone || isActive ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {title}
                    </span>
                    {isDone && <span className="text-xs font-medium text-success">Done</span>}
                  </div>
                  <div
                    className={cn(
                      "grid transition-[grid-template-rows,opacity] duration-200 ease-out",
                      isActive ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
                    )}
                  >
                    <p className="overflow-hidden pt-0.5 text-xs text-muted-foreground">{detail}</p>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>

        <footer className="flex items-center justify-between gap-2 border-t pt-3">
          <Button variant="ghost-muted" size="sm" onClick={showLog.onAct}>
            <TerminalIcon aria-hidden className="size-3.5" />
            Show log
          </Button>
          <Button variant="ghost-muted" size="sm" onClick={onLeave}>
            {leave.name}
          </Button>
        </footer>
      </section>
    </main>
  );
}
