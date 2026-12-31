import type { CallId } from "@loft/domain/CallId";
import type { EngineEvent } from "@loft/engine/Engine";
import * as Tool from "@loft/engine/Tool";
import * as Exit from "effect/Exit";

import type { HeldCall, HeldExit } from "./heldCall.ts";
import type { LeftCallInThread } from "./LeftCallStore.ts";

type Reply = { readonly left: "notRun" } | { readonly left: "goesOn"; readonly n: number };

/** What the agent of a session knows of its calls, and what is there of those that it is told nothing of yet. */
export const makeToldCalls = (stored: ReadonlyArray<LeftCallInThread>) => {
  /** What it was told in place of results: that a call was not run, or by which number it goes on. */
  const replies = new Map<CallId, Reply>(stored.map(({ callId, n }) => [callId, { left: "goesOn", n }]));
  /** Those whose result is not told, though they may be over: what they printed is shown until it is. */
  const untold = new Map<CallId, HeldCall>();
  /**
   * What a person answered to calls whose agent waited for them: an engine that is stopped just then drops it, though the
   * person was told that it counts. It is kept, as what records it may be undone, and done again.
   */
  const late = new Map<CallId, Tool.ToolOutput>();
  return {
    begins: (one: HeldCall): void => {
      untold.set(one.callId, one);
    },
    goesOn: (callId: CallId, n: number): void => {
      replies.set(callId, { left: "goesOn", n });
    },
    notRun: (callId: CallId): void => {
      replies.set(callId, { left: "notRun" });
    },
    keepLate: ({ callId }: HeldCall, exit: HeldExit): void => {
      const output = Exit.isSuccess(exit) ? Tool.outputOf(exit.value) : undefined;
      if (output?.byPerson !== undefined || output?.byAccess !== undefined) {
        late.set(callId, output);
      }
    },
    follow: (event: EngineEvent): void => {
      if (event._tag === "Item" && event.content._tag === "ToolResult") {
        untold.delete(event.content.callId);
      } else if (event._tag === "Ended") {
        untold.clear();
      }
    },
    numberOf: (callId: CallId) => {
      const reply = replies.get(callId);
      return reply?.left === "goesOn" ? reply.n : undefined;
    },
    toldOf: (callId: CallId) => replies.get(callId)?.left,
    printedBy: (callId: CallId) => untold.get(callId)?.output ?? "",
    lateOf: (callId: CallId) => late.get(callId),
  };
};
export type ToldCalls = ReturnType<typeof makeToldCalls>;
