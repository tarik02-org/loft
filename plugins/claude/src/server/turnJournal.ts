import { throughOutages } from "@loft/database/statements";
import { ModelId, modelIdOf, partsOf } from "@loft/domain/Model";
import { factsOf } from "@loft/domain/ToolFacts";
import type { EngineEvent, LateResult, LeaseLost, OpenOptions } from "@loft/engine/Engine";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";

import type { SessionRows } from "./SessionRows.ts";
import type { makeCalls } from "./calls.ts";
import { lateEntries } from "./lateResults.ts";
import { lineOf } from "./outbox.ts";
import type { Outbox } from "./outbox.ts";
import { readKept } from "./said.ts";
import type { Kept } from "./said.ts";
import type { SessionState } from "./sessionState.ts";
import type { SessionLines } from "./sessionStore.ts";
import { makeTranslation } from "./translation.ts";
import type { Owed, Priced } from "./usageLedger.ts";

interface JournalOptions {
  readonly state: Pick<SessionState, "harness" | "hasBegun" | "turn">;
  readonly rows: SessionRows;
  readonly lines: SessionLines;
  readonly sink: OpenOptions["sink"];
  readonly outbox: Outbox;
  readonly calls: Pick<Effect.Success<ReturnType<typeof makeCalls>>, "kept" | "ended">;
  /** There is something new to be shown. */
  readonly show: () => void;
}

const resultItem = ({ callId, name, output, isError }: LateResult, nativeId: string): EngineEvent => ({
  _tag: "Item",
  nativeId,
  content: { _tag: "ToolResult", callId, name, text: output.text, ...factsOf(output), isError },
});

/** Writes down what is said, in the records of Loft and in those of the SDK, so that both say the same. */
export const makeTurnJournal = Effect.fnUntraced(function* ({
  state,
  rows,
  lines,
  sink,
  outbox,
  calls,
  show,
}: JournalOptions) {
  const random = yield* SecureRandom.SecureRandom;

  const record = Effect.fnUntraced(function* (events: ReadonlyArray<EngineEvent>) {
    if (events.length === 0) {
      return;
    }
    const taken = events.flatMap((event) => (event._tag === "Taken" ? [event.nativeId] : []));
    if (taken.length > 0) {
      state.turn = state.turn === "none" ? "open" : state.turn;
      state.hasBegun = true;
      outbox.settle(taken);
    }
    yield* sink.record(events);
    yield* throughOutages(rows.dropMessages(taken));
    for (const event of events) {
      if (event._tag === "Item") {
        const { content, nativeId } = event;
        lines.said(lineOf(nativeId));
        if (content._tag === "Assistant") {
          content.toolCalls.forEach(({ callId }) => calls.kept(callId));
        } else {
          calls.ended(content.callId);
        }
      }
    }
    show();
  });

  // The end of a turn is told once all that was said in it is written, so that the next process finds nothing to add.
  const endTurn = Effect.fnUntraced(function* (events: ReadonlyArray<EngineEvent>, ended: EngineEvent) {
    yield* lines.written;
    const { row: upTo, spoken: at } = lines.last();
    state.turn = "none";
    lines.turnEnded();
    yield* record([...events, ...(at === undefined ? [] : [{ _tag: "ForkPoint", at } as const]), ended]);
    yield* throughOutages(rows.settle(upTo, at));
  });

  /** What Loft knows of these lines, by their names there. */
  const namesOf = (kept: ReadonlyArray<Kept>): ReadonlyArray<string> =>
    makeTranslation({ messageOf: outbox.messageOf, model: () => ({ id: ModelId.make(""), price: null }) })
      .kept(kept)
      .told.flatMap((event) => ("nativeId" in event ? [event.nativeId] : []));

  const append = (entries: Parameters<typeof rows.append>[2]) =>
    throughOutages(rows.append(sink.inTransaction.guard, "", entries));
  /** Writes down what calls came to as the SDK would have. Answers with the last line, if the session waits for just these. */
  const writeLate = Effect.fnUntraced(function* (results: ReadonlyArray<LateResult>) {
    if (state.harness !== undefined) {
      return undefined;
    }
    const uuids = yield* Effect.forEach(results, () => random.uuidV4());
    const at = DateTime.formatIso(yield* DateTime.now);
    const entries = lateEntries(yield* rows.unsettled, results, uuids, at);
    if (entries === undefined) {
      return undefined;
    }
    lines.reached(yield* append(entries), undefined);
    yield* sink.record(results.map((result, index) => resultItem(result, uuids[index] ?? "")));
    return uuids.at(-1);
  });

  /**
   * Tells what the store has and Loft was not told of, as the server stopped in between. Answers what was used then and
   * has no event yet.
   */
  const takeUp = Effect.fnUntraced(function* (model: Priced | null): Effect.fn.Return<Owed | undefined, LeaseLost> {
    const left: Array<Kept> = [];
    for (const { n, entry } of yield* rows.unsettled) {
      const read = readKept(entry);
      if (read._tag === "Broken") {
        const { kind, where } = read;
        yield* Effect.logError("A line of a session is in a form that is not known", {
          messageKind: kind,
          field: where,
        });
      }
      const kept = read._tag === "Known" ? read.message : undefined;
      lines.reached(n, kept?.type === "assistant" || kept?.type === "user" ? entry.uuid : undefined);
      if (kept !== undefined) {
        left.push(kept);
      }
    }
    if (left.length > 0) {
      const worked = model ?? { id: ModelId.make(""), price: null };
      const translation = makeTranslation({
        messageOf: outbox.messageOf,
        model: (fallback) =>
          fallback === undefined ? worked : { id: modelIdOf(partsOf(worked.id).provider, fallback), price: null },
      });
      const { told: missed, isDone } = translation.kept(left);
      if (isDone) {
        yield* endTurn(missed, { _tag: "Ended", state: "done" });
      } else {
        yield* sink.record(missed);
        return translation.owed();
      }
    }
    return undefined;
  });

  /** Has Loft alone keep what a call came to: the agent is told of it in a message, as its session does not have it. */
  const tellLate = (result: LateResult) => sink.record([resultItem(result, `untaken:${result.callId}`)]);

  return { record, endTurn, writeLate, tellLate, takeUp, namesOf };
});
export type TurnJournal = Effect.Success<ReturnType<typeof makeTurnJournal>>;
