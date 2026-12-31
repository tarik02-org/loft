import { ask } from "@loft/database/Store";
import { LEFT_TOOL } from "@loft/domain/OwnTool";
import type * as Thread from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { nameOfLeft } from "../threads/outcomes.ts";
import type { BenchesOptions } from "./callBench.ts";
import { GoingCalls } from "./GoingCalls.ts";
import { endCall, endingOf, numberOf, printed } from "./heldCall.ts";
import { LeftCallStore } from "./LeftCallStore.ts";

/** With which an agent looks at the calls that it went on without, stops them, and says which are meant to be silent. */
export const makeLeftCallTool = Effect.fnUntraced(function* ({ show }: Pick<BenchesOptions, "show">) {
  const store = yield* LeftCallStore;
  const going = yield* GoingCalls;
  return (threadId: Thread.ThreadId): Tool.Tool =>
    Tool.own({
      name: LEFT_TOOL,
      description:
        "For a call that goes on beside you, as you were told in the place of its result: `look` how far it is, `stop` it, or `mute` it, so that you are not told any more that it prints nothing. What it comes to is sent to you by itself.",
      input: Schema.Struct({
        call: Schema.String.annotate({ description: "Such as `call-1`" }),
        do: Schema.Literals(["look", "stop", "mute"]),
      }),
      resumable: true,
      run: Effect.fnUntraced(function* ({ call, do: what }, { callId }) {
        const one = going.of(threadId).find((held) => {
          const n = numberOf(held);
          return n !== undefined && nameOfLeft(n) === call;
        });
        if (one === undefined) {
          const stored = yield* ask(store.ofThread(threadId));
          return yield* Tool.failed(
            stored.some(({ n }) => nameOfLeft(n) === call)
              ? `${call} does not go on any more. What it came to was sent to you, or comes next.`
              : `There is no ${call}.`,
          );
        }
        /** One that an agent has stopped is not told of any more. */
        const isOver = () => one.state._tag === "Ended" && endingOf(one)?._tag !== "ByAgent";
        const hasCome = `${call} has ended. What it came to is sent to you by itself.`;
        if (isOver()) {
          return hasCome;
        }
        if (what === "look") {
          return `${call}, a call of ${one.name}, goes on. Until now:\n${printed(one)}`;
        }
        if (what === "mute") {
          yield* ask(store.mute({ threadId, callId: one.callId }));
          one.isMuted = true;
          yield* show(threadId);
          return `${call} goes on, and you are not told any more that it prints nothing. What it comes to is still sent to you.`;
        }
        const stopped = yield* endCall(one, { _tag: "ByAgent", callId });
        if (isOver()) {
          return hasCome;
        }
        if (!stopped) {
          return `${call} is stopping. Until now:\n${printed(one)}`;
        }
        return `${call} is stopped, and nothing more will be sent of it. Until then:\n${printed(one)}`;
      }),
    });
});
