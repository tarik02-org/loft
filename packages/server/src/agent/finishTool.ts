import { ask } from "@loft/database/Store";
import { FINISH_TOOL } from "@loft/domain/OwnTool";
import type * as Thread from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ThreadInbox } from "../history/ThreadInbox.ts";
import { Machines } from "../machines/Machines.ts";
import { alongOf } from "../threads/Forwards.ts";
import { nameOfLeft } from "../threads/outcomes.ts";
import { isBackgroundCommand } from "./bashTool.ts";
import { GoingCalls } from "./GoingCalls.ts";
import { Files, Forward, makeHandingOn } from "./handingOn.ts";
import { numberOf } from "./heldCall.ts";
import { makeHolds } from "./holds.ts";

/** With which an agent that another one gave work says that it is over, and what is the answer. Its turn ends with it. */
export const makeFinishTool = Effect.fn("makeFinishTool")(function* (
  thread: Pick<Thread.Thread, "id" | "parent" | "projectId" | "startedBy">,
) {
  const inbox = yield* ThreadInbox;
  const handing = yield* makeHandingOn(thread);
  const machines = yield* Machines;
  const going = yield* GoingCalls;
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
      keep_running: Schema.optionalKey(
        Schema.Array(Schema.NonEmptyString).annotate({
          description:
            "Only for servers or watchers you leave running: their call names, such as `call-1`, from `bash` with `background: true`. Never for tests or builds",
        }),
      ),
      forward: Forward,
      files: Files,
    }),
    resumable: true,
    run: Effect.fnUntraced(function* ({ status, forward, files, keep_running = [] }, { callId }) {
      // If it was refused one, it is done without, and could not end that wait itself.
      yield* machines.needsNone(thread.id);
      const [first] = status === "completed" ? yield* ask(inbox.unanswered(thread.id)) : [];
      const holds = first === undefined ? [] : (yield* holdsOf(thread, { isStopped: false }))(first);
      const waits = holds.filter((one) => {
        if (one._tag !== "Call" || keep_running.length === 0) {
          return true;
        }
        const call = going.find(thread.id, one.callId);
        if (call?.name !== "bash" || !isBackgroundCommand(call.input)) {
          return true;
        }
        const n = numberOf(call);
        return n === undefined || !keep_running.includes(nameOfLeft(n));
      });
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
