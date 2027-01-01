import { EngineFailed } from "@loft/engine/Engine";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Latch from "effect/Latch";
import * as Scope from "effect/Scope";

import type { SessionRows } from "./SessionRows.ts";
import { makeOpenRun } from "./openRun.ts";
import type { Run, RunsOptions } from "./openRun.ts";
import { textPart } from "./outbox.ts";
import type { Outbox } from "./outbox.ts";
import { isBusy, isToCompact, isWorking, nextOf, NO_PROGRAM, runningOf } from "./sessionState.ts";
import type { SessionState } from "./sessionState.ts";
import type { Owed } from "./usageLedger.ts";

interface ControllerOptions extends Omit<RunsOptions, "messageOf" | "owes" | "rows"> {
  readonly state: SessionState;
  readonly rows: SessionRows;
  readonly outbox: Outbox;
  /** What a new session is told before its first message. */
  readonly seed: string | null;
  /** What was used before, and is not told yet. */
  readonly owed: Owed | undefined;
  /** Is open while there is nothing to do. */
  readonly idle: Latch.Latch;
  /** Waits for the lines that are written now. */
  readonly written: Effect.Effect<void>;
  readonly breakWith: (error: EngineFailed) => Effect.Effect<void>;
}

/** Has a program run while there is something to do, gives it that, and ends it. */
export const makeRunController = Effect.fnUntraced(function* ({
  state,
  outbox,
  seed,
  owed: owedBefore,
  idle,
  written,
  breakWith,
  ...opening
}: ControllerOptions) {
  const { programs, rows, scope } = opening;
  const closeRun: Effect.Effect<void> = Effect.suspend(() => {
    const run = runningOf(state);
    programs.works(closeRun);
    if (run === undefined) {
      return Effect.void;
    }
    run.program.rests(!isWorking(state, outbox));
    state.program = NO_PROGRAM;
    // One that hung in the middle of an answer never says its end.
    state.isAnswering = false;
    return Scope.close(run.scope, Exit.void);
  });

  const rest = Effect.gen(function* () {
    if (isBusy(state, outbox)) {
      return;
    }
    state.isStopping = false;
    const running = runningOf(state);
    if (running !== undefined) {
      if (running.own.mostDollars !== undefined) {
        // It counts for as long as it runs, and the next run may cost as much again.
        yield* closeRun;
      } else {
        running.hasRested = true;
        running.program.rests(true);
        yield* programs.rests(closeRun);
      }
    }
    yield* Latch.open(idle);
  });

  /** Of the last answer that Loft was not told of. */
  let owed = owedBefore;
  const start = yield* makeOpenRun({
    ...opening,
    messageOf: outbox.messageOf,
    owes: () => {
      const now = owed;
      owed = undefined;
      return now;
    },
  });

  /** Does what there is to do, if it can be done now. */
  const look = Effect.gen(function* () {
    const next = nextOf(state, outbox);
    // What waits is kept, and the next process gives it.
    if (state.settings === undefined || state.isPaused || next === "nothing") {
      return;
    }
    if (next === "startAnother") {
      yield* closeRun;
    }
    const running = runningOf(state);
    if (running === undefined) {
      state.isOutdated = false;
      const fiber = yield* start(state.settings, state.turn === "goesOn").pipe(
        Effect.tapCause((cause) => breakWith(new EngineFailed({ operation: "start", cause }))),
        // BOUNDARY: breakWith reports the entire startup fiber failure to the session before this fork ends.
        Effect.ignoreCause,
        Effect.forkIn(scope),
      );
      state.program = { _tag: "Starting", fiber };
      return;
    }
    const { program } = running;
    program.rests(false);
    programs.works(closeRun);
    const isFirstOfAll = !state.hasBegun && !outbox.hasGiven();
    for (const [index, { uuid, content }] of outbox.give().entries()) {
      const isFirst = index === 0 && isFirstOfAll && seed !== null;
      program.give({ uuid, content: isFirst ? [textPart(seed), ...content] : content });
    }
    const { compaction } = state;
    if (compaction !== undefined && isToCompact(state, outbox)) {
      compaction.isAsked = true;
      // A command is one line.
      program.give({ command: ["/compact", ...(compaction.keep?.split(/\s+/) ?? [])].join(" ").trim() });
    }
  });

  /**
   * Takes back what was given to a program that had rested until then, and was dead before anybody noticed. One that dies
   * of a message has written it down, or was not well before: then the next one would die of it too.
   */
  const takeBack = Effect.fnUntraced(function* ({ hasRested }: Run) {
    if (!hasRested || state.turn !== "none" || state.isStopping || state.compaction !== undefined) {
      return false;
    }
    yield* written;
    if ((yield* rows.known(outbox.givenNames())).size > 0) {
      return false;
    }
    outbox.takeBack();
    return true;
  });

  return { look, rest, closeRun, takeBack };
});
export type RunController = Effect.Success<ReturnType<typeof makeRunController>>;
