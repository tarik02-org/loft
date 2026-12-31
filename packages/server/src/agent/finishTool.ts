import { FINISH_TOOL } from "@loft/domain/OwnTool";
import type * as Thread from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Machines } from "../machines/Machines.ts";
import { alongOf } from "../threads/Forwards.ts";
import { Threads } from "../threads/Threads.ts";
import { Files, Forward, makeHandingOn } from "./handingOn.ts";
import { makeHolds } from "./holds.ts";

/** With which an agent that another one gave work says that it is over, and what is the answer. Its turn ends with it. */
export const makeFinishTool = Effect.fn("makeFinishTool")(function* (
  thread: Pick<Thread.Thread, "id" | "parent" | "projectId" | "startedBy">,
) {
  const threads = yield* Threads;
  const handing = yield* makeHandingOn(thread);
  const machines = yield* Machines;
  const holdsOf = yield* makeHolds;
  return Tool.own({
    name: FINISH_TOOL,
    description:
      "Ends your work, with the answer for the agent that gave it to you: it reads nothing else, so put all it asked for there. Not while something is still to come that you wait for: then only end your turn.",
    input: Schema.Struct({
      status: Schema.Literals(["completed", "blocked"]).annotate({
        description: "`blocked` if you cannot go on without something: say in the answer what that is",
      }),
      answer: Schema.NonEmptyString,
      forward: Forward,
      files: Files,
    }),
    resumable: true,
    run: Effect.fnUntraced(function* ({ status, forward, files }, { callId }) {
      // If it was refused one, it is done without, and could not end that wait itself.
      yield* machines.needsNone(thread.id);
      const [first] = status === "completed" ? yield* threads.unanswered(thread.id) : [];
      const waits = first === undefined ? [] : (yield* holdsOf(thread, { isStopped: false }))(first);
      if (waits.length > 0) {
        return yield* Tool.failed(
          `Not yet: you still wait for ${waits.map(({ name }) => `“${name}”`).join(", ")}. End your turn, and finish once it has come. If you do not need it, stop or end it first.`,
        );
      }
      const handed = yield* handing.take({ forward, files }, { threadId: thread.id, callId });
      yield* handing.keep(handed);
      return { text: "The answer is given.", endsTurn: true, ...alongOf(handed) };
    }),
  });
});
