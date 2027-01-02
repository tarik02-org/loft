import { ASK_TOOL } from "@loft/domain/OwnTool";
import { isWaitedFor } from "@loft/domain/Request";
import type { Thread } from "@loft/domain/Thread";
import { isStillAtWork } from "@loft/domain/WaitsFor";
import * as Effect from "effect/Effect";

import { Requests } from "../access/Requests.ts";
import { Waiting } from "../threads/Waiting.ts";

/** For who waits until a thread is done: whether anything of its work goes on, or is to. */
export const makeIsAtWork = Effect.fn("makeIsAtWork")(function* () {
  const requests = yield* Requests;
  const waiting = yield* Waiting;
  return Effect.fnUntraced(function* ({ id, state, leftCalls = [] }: Pick<Thread, "id" | "state" | "leftCalls">) {
    // A question is a call that goes on too, and one that its agent went on without may never be answered.
    if (state === "running" || leftCalls.some(({ tool }) => tool !== ASK_TOOL)) {
      return true;
    }
    const isAsking = (yield* requests.ofThread(id)).some((one) => one.answer === null && isWaitedFor(one));
    return isAsking || isStillAtWork(yield* waiting.of(id));
  });
});
