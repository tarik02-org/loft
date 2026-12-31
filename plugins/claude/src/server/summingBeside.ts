import { throughOutages } from "@loft/database/statements";
import type { OpenOptions } from "@loft/engine/Engine";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Scope from "effect/Scope";

import type { SessionRows } from "./SessionRows.ts";
import type { makeCalls } from "./calls.ts";
import { sumUpCopy } from "./copyRun.ts";
import { joinedLines, wholeSteps } from "./joining.ts";
import type { RunsOptions } from "./openRun.ts";
import type { Outbox } from "./outbox.ts";
import type { RunController } from "./runController.ts";
import { keptIn } from "./said.ts";
import { runningOf } from "./sessionState.ts";
import type { SessionState } from "./sessionState.ts";
import type { SessionLines } from "./sessionStore.ts";
import type { Step } from "./steps.ts";
import { summaryIn } from "./translation.ts";
import type { TurnJournal } from "./turnJournal.ts";

interface SummingOptions extends Pick<RunsOptions, "native" | "place" | "programs"> {
  readonly state: SessionState;
  readonly rows: SessionRows;
  readonly lines: SessionLines;
  readonly sink: OpenOptions["sink"];
  readonly outbox: Outbox;
  readonly calls: Effect.Success<ReturnType<typeof makeCalls>>;
  readonly journal: TurnJournal;
  readonly runs: RunController;
  readonly tell: (step: Step) => void;
  readonly scope: Scope.Scope;
}

/**
 * Has the conversation summed up beside itself once it is as large as Loft says, so that the agent does not wait. The
 * summary takes its place where a step is over: another program then goes on from it, as after a restart.
 */
export const makeSummingBeside = ({
  state,
  rows,
  lines,
  sink,
  outbox,
  calls,
  journal,
  runs,
  tell,
  scope,
  ...running
}: SummingOptions) => {
  /** Whatever was made is of no use any more. */
  const drop = Effect.suspend(() => {
    const { ahead } = state;
    state.ahead = undefined;
    if (calls.held() !== undefined && !state.isPaused) {
      calls.letGo("give");
    }
    return ahead?._tag === "Making" ? Fiber.interrupt(ahead.fiber) : Effect.void;
  });

  const begin = Effect.fnUntraced(function* (settings: NonNullable<SessionState["settings"]>) {
    const { context } = state;
    // Both lines of a step are written by then, or it ends with the one before.
    yield* lines.written;
    const session = (yield* rows.load("")).map(({ entry }) => entry);
    const copied = wholeSteps(session);
    if (copied === undefined) {
      return;
    }
    const making = sumUpCopy({ ...running, calls }, settings, session.slice(0, copied)).pipe(
      Effect.match({
        onSuccess: (summary) => ({ _tag: "Ready", summary, context }) as const,
        onFailure: (error) => ({ _tag: "Failed", error }) as const,
      }),
      Effect.tap((made) =>
        made._tag === "Failed"
          ? Effect.logWarning("A conversation was not summed up beside itself", { error: made.error })
          : Effect.void,
      ),
      Effect.map((made) => {
        state.ahead = made._tag === "Failed" ? { _tag: "Failed" } : made;
        tell({ _tag: "Look" });
      }),
    );
    state.ahead = { _tag: "Making", fiber: yield* Effect.forkIn(making, scope) };
  });

  /** Puts it into the lines that the next program reads, while none runs. Answers whether that could be done. */
  const place = Effect.fnUntraced(function* () {
    const { ahead } = state;
    if (ahead?._tag !== "Ready") {
      return false;
    }
    const { copied, written, used } = ahead.summary;
    const session = (yield* rows.load("")).map(({ entry }) => entry);
    const joined = joinedLines({ session, copied, written });
    const summary = summaryIn(joined?.lines[1]);
    if (joined === undefined || summary === undefined) {
      yield* Effect.logWarning("The lines of a summary are not as they were known to be");
      state.ahead = { _tag: "Failed" };
      return false;
    }
    const last = yield* throughOutages(rows.append(sink.inTransaction.guard, "", joined.lines));
    lines.reached(last, undefined);
    state.ahead = undefined;
    // What was said since is about as large as the conversation has grown.
    state.context = joined.size === undefined ? 0 : joined.size + Math.max(0, state.context - ahead.context);
    const stays = journal.namesOf(joined.stays.flatMap((line) => keptIn(line) ?? []));
    yield* journal.record([
      {
        _tag: "Compacted",
        nativeId: joined.lines[1].uuid,
        summary,
        ...(stays[0] === undefined ? {} : { keepsFrom: stays[0] }),
        used: { models: used, ...(state.context === 0 ? {} : { context: state.context }) },
      },
    ]);
    return true;
  });

  /** In the middle of a turn: what the last call of a step came to is kept, and nobody was given it yet. */
  const placeInTurn = Effect.fnUntraced(function* () {
    const held = calls.held();
    if (held === undefined || !calls.isAloneHeld() || state.isAnswering) {
      return;
    }
    yield* lines.allWritten;
    // One that is on its way would be lost with the program: it goes at the next step.
    const isGiven = outbox.hasGiven() && (yield* rows.known(outbox.givenNames())).size > 0;
    if (isGiven || (yield* journal.writeLate([held])) === undefined) {
      calls.letGo("give");
      return;
    }
    calls.ended(held.callId);
    calls.letGo("forget");
    outbox.takeBack();
    yield* runs.closeRun;
    yield* calls.stopAll;
    yield* place();
    state.turn = "goesOn";
    yield* runs.look;
  });

  /** After each thing that happens in the session. */
  const look = Effect.gen(function* () {
    const { settings, ahead, program, turn } = state;
    // A program that has the record itself sums up there.
    if (state.harness !== undefined) {
      return;
    }
    if (state.isPaused || state.isStopping || state.isOver || program._tag === "Starting" || settings === undefined) {
      return;
    }
    if (state.compaction !== undefined) {
      // The one that a person asks for is of all that was said.
      yield* drop;
      return;
    }
    if (ahead?._tag === "Ready") {
      if (turn !== "none") {
        yield* placeInTurn();
      } else if (!outbox.hasGiven()) {
        yield* runs.closeRun;
        yield* place();
        yield* throughOutages(rows.settle(lines.last().row));
        yield* runs.look;
      }
      return;
    }
    const { compactAt } = settings;
    if (ahead === undefined && compactAt !== null && state.context >= compactAt && runningOf(state) !== undefined) {
      yield* begin(settings);
    }
  });

  return {
    look,
    drop,
    /** The program has summed up by itself: whatever is made beside it is of what is not there any more. */
    summedUp: Effect.andThen(
      drop,
      Effect.sync(() => {
        state.context = 0;
      }),
    ),
  };
};
export type SummingBeside = ReturnType<typeof makeSummingBeside>;
