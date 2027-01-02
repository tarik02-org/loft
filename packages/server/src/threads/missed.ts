import { ask } from "@loft/database/Store";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import { History } from "../history/History.ts";
import { MarkStore } from "../history/MarkStore.ts";
import { outcomeKey, reportKey, ThreadInbox } from "../history/ThreadInbox.ts";
import { MissedStore } from "./MissedStore.ts";
import type { MissedOutcome } from "./MissedStore.ts";
import { nameOfLeft } from "./outcomes.ts";

/**
 * What becomes of subagents and of calls that were left when a thread shows another branch, which may not have asked them
 * anything, or is a fork: `docs/internals/harnesses.md`.
 */
export const makeMissed = Effect.fn("makeMissed")(function* () {
  const inbox = yield* ThreadInbox;
  const marks = yield* MarkStore;
  const missed = yield* MissedStore;
  const history = yield* History;
  return {
    /** Those at work on what the thread does not show being asked for. What they still say is told to nobody. */
    giveUpStrays: Effect.fn("missed.giveUpStrays")(function* (id: Thread.ThreadId) {
      const strays: Array<Thread.ThreadId> = [];
      for (const { child, task, callId } of yield* ask(missed.working(id))) {
        if ((yield* history.callAt(id, callId)) !== undefined) {
          continue;
        }
        // One that has answered already works on what a person asked it.
        if (yield* ask(inbox.withhold(id, reportKey(task)))) {
          strays.push(child);
        }
      }
      return strays;
    }),

    /**
     * Sends again the reports that came while another branch was shown, if this one shows what they answer: its agent
     * would wait for them forever.
     */
    bringReports: Effect.fn("missed.bringReports")(function* (id: Thread.ThreadId) {
      const found = yield* ask(missed.reports(id));
      if (found.length === 0) {
        return;
      }
      const branchId = yield* history.branch(id);
      for (const { task, callId, report } of found) {
        if ((yield* history.callAt(id, callId)) !== undefined) {
          yield* ask(inbox.sendAgain(report, `${reportKey(task)}:${branchId}`));
        }
      }
    }),

    /**
     * What calls came to that this branch says nothing of. To be asked before a new message has the agent work: only then
     * can one that an agent at work has not taken yet be told from one that was lost.
     */
    outcomesFor: Effect.fn("missed.outcomesFor")(function* (id: Thread.ThreadId) {
      const left = yield* ask(missed.outcomes(id));
      const onTheirWay = new Set(
        (left.length === 0 ? [] : yield* ask(inbox.untaken(id))).flatMap(({ message }) =>
          message._tag === "Outcome" && message.state !== "silent" ? [message.callId] : [],
        ),
      );
      return left.filter(({ callId }) => !onTheirWay.has(callId));
    }),
    /**
     * Sends those that this branch shows as going on: they were stopped, or ended while another branch was shown, or run in
     * the thread that this one was forked from. Its agent would wait forever.
     */
    bringOutcomes: Effect.fn("missed.bringOutcomes")(function* (
      id: Thread.ThreadId,
      left: ReadonlyArray<MissedOutcome>,
    ) {
      if (left.length === 0) {
        return;
      }
      const branchId = yield* history.branch(id);
      for (const { callId, n, tool, outcome, endedBy } of left) {
        const isShown = (yield* history.callAt(id, callId)) !== undefined;
        // Its agent ended it itself, and has heard so.
        const isKnown = endedBy !== null && (yield* history.callAt(id, endedBy)) !== undefined;
        if (!isShown || isKnown) {
          continue;
        }
        const message = outcome ?? {
          _tag: "Outcome" as const,
          callId,
          call: nameOfLeft(n),
          name: tool,
          state: "elsewhere" as const,
          text: "",
        };
        const ceiling = yield* ask(marks.of({ threadId: id, callId }));
        yield* ask(inbox.add(id, message, `${outcomeKey(callId)}:${branchId}`, { ceiling }));
      }
    }),
  };
});
