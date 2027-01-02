import type { ThreadId } from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import * as Effect from "effect/Effect";

const MOST = 500;

const keyOf = (threadId: ThreadId, { callId }: Pick<Tool.ToolCall, "callId">) => `${threadId} ${callId}`;

/**
 * What a call is about to do, as the person was shown it. Loft asks a tool for that once more right before it runs, and
 * refuses the call if it is something else by then. So what runs takes that from here, and looks nothing up anew.
 */
export const makePlans = <Plan>() => {
  const plans = new Map<string, Plan>();
  return {
    keep: (call: Pick<Tool.ToolCall, "callId">, plan: Plan) =>
      Effect.map(Caller, ({ threadId }) => {
        const [oldest] = plans.keys();
        if (plans.size >= MOST && oldest !== undefined) {
          plans.delete(oldest);
        }
        plans.set(keyOf(threadId, call), plan);
        return plan;
      }),
    take: (call: Pick<Tool.ToolCall, "callId">) =>
      Effect.flatMap(Caller, ({ threadId }) => {
        const key = keyOf(threadId, call);
        const plan = plans.get(key);
        plans.delete(key);
        return plan === undefined
          ? Effect.fail(Tool.failed("Nobody knows any more what this was to do, so nothing was done. Call it again."))
          : Effect.succeed(plan);
      }),
  };
};
