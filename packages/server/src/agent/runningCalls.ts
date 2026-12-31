import type { CallId } from "@loft/domain/CallId";
import type { ThreadId } from "@loft/domain/Thread";
import type * as Tool from "@loft/engine/Tool";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { GoingCalls } from "./GoingCalls.ts";
import { isLeft, makeHeldCall } from "./heldCall.ts";
import type { HeldCall } from "./heldCall.ts";
import type { BenchOptions } from "./LeftCalls.ts";

interface RunningOptions extends Pick<BenchOptions, "threadId" | "callsOf"> {
  readonly going: GoingCalls["Service"];
  /** What the calls work with is closed from here, as their own scope may be closed by then. */
  readonly outer: Scope.Scope;
  readonly show: (id: ThreadId) => Effect.Effect<void>;
}

/** The calls of one session that run, with their tools, and what is closed once none of them goes on. */
export const makeRunningCalls = ({ threadId, callsOf, going, outer, show }: RunningOptions) => {
  const tools = new Map<string, Tool.Tool>();
  const running = new Map<CallId, HeldCall>();
  const hasLeft = () => [...running.values()].some(isLeft);
  /** Closes what the calls work with, once none goes on. */
  let close: Effect.Effect<void> | undefined;

  return {
    know: (tool: Tool.Tool): void => {
      tools.set(tool.name, tool);
    },
    toolOf: (name: string) => tools.get(name),
    isInBackground: ({ name, input }: Pick<HeldCall, "name" | "input">) =>
      tools.get(name)?.inBackground?.(input) === true,
    all: (): ReadonlyArray<HeldCall> => [...running.values()],
    hold: ({ callId, name, input, since }: Pick<HeldCall, "callId" | "name" | "input" | "since">): HeldCall => {
      const isLeavable = tools.get(name)?.leavable === true;
      const one = makeHeldCall({ callId, name, input, isLeavable, since, calls: () => callsOf(callId) });
      running.set(callId, one);
      going.runs(threadId, one);
      return one;
    },
    /** The one whose script made a call. */
    scriptOf: (callId: CallId) => [...running.values()].find((one) => callId.startsWith(`${one.callId}/`)),
    /** Has all know that it goes on without its agent. */
    goesOn: (one: HeldCall): void => {
      going.add(threadId, one);
    },
    /** Whether it goes on in this process, for whichever session. */
    isGoing: (callId: CallId) => going.find(threadId, callId) !== undefined,
    /** It is over, and its agent has waited for it. */
    drop: ({ callId }: HeldCall): void => {
      running.delete(callId);
      going.over(threadId, callId);
    },
    /** Nothing of it goes on any more. Then what it worked with may be closed, and whoever does this with it. */
    letGo: Effect.fnUntraced(function* (one: HeldCall, last: Effect.Effect<void> = Effect.void) {
      going.remove(threadId, one.callId);
      going.over(threadId, one.callId);
      running.delete(one.callId);
      yield* show(threadId);
      yield* last;
      yield* Deferred.succeed(one.over, undefined);
      if (close !== undefined && !hasLeft()) {
        yield* Effect.forkIn(close, outer);
      }
    }),
    closeWith: (closing: Effect.Effect<void>) =>
      Effect.suspend(() => {
        if (hasLeft()) {
          close = closing;
          return Effect.void;
        }
        return closing;
      }),
    settled: Effect.suspend(() =>
      Effect.forEach([...running.values()], ({ over }) => Deferred.await(over), { discard: true }),
    ),
  };
};
export type RunningCalls = ReturnType<typeof makeRunningCalls>;
