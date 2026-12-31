import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

import type { SessionRows } from "./SessionRows.ts";
import type { makeCalls } from "./calls.ts";
import type { Outbox } from "./outbox.ts";
import type { SessionState } from "./sessionState.ts";
import type { SessionLines } from "./sessionStore.ts";
import type { TurnJournal } from "./turnJournal.ts";

/** An answer that is held is lost if the line of its call is not written first, so a slow database gets longer. */
const TIME_TO_KEEP = "30 seconds";

interface PausingOptions {
  readonly state: SessionState;
  readonly rows: Pick<SessionRows, "pauseAt">;
  readonly lines: Pick<SessionLines, "allWritten">;
  readonly outbox: Pick<Outbox, "hasGiven">;
  readonly calls: Pick<Effect.Success<ReturnType<typeof makeCalls>>, "held" | "isAloneHeld" | "canBeLeft" | "ended">;
  readonly journal: Pick<TurnJournal, "tellLate" | "writeLate">;
}

/** Has the session come to rest between two steps, so that the next server goes on with it. */
export const makePausing = Effect.fnUntraced(function* ({
  state,
  rows,
  lines,
  outbox,
  calls,
  journal: { tellLate, writeLate },
}: PausingOptions) {
  const paused = yield* Deferred.make<void>();
  const rested = () => {
    state.isAtRest = true;
    Deferred.doneUnsafe(paused, Effect.void);
  };
  /** Looks whether the session can be closed now without a loss, once it was asked to come to rest. */
  const lookPaused = Effect.gen(function* () {
    if (!state.isPaused || state.isAnswering) {
      return;
    }
    const held = calls.held();
    if (held !== undefined && calls.isAloneHeld()) {
      yield* Effect.timeoutOption(lines.allWritten, TIME_TO_KEEP);
      const last = yield* writeLate([held]);
      if (last !== undefined) {
        yield* rows.pauseAt(last);
      } else if (state.harness !== undefined) {
        yield* tellLate(held);
      } else {
        yield* Effect.logWarning("What a call came to was not kept for the next server", { callId: held.callId });
      }
      calls.ended(held.callId);
      rested();
      return;
    }
    const isIdle =
      state.program._tag === "None" ||
      (state.turn === "none" && !outbox.hasGiven() && state.compaction?.isAsked !== true);
    // One that was just told to go on is about to ask its model.
    if (isIdle || (held === undefined && calls.canBeLeft())) {
      rested();
    }
  });

  return { look: lookPaused, paused: Deferred.await(paused) };
});
