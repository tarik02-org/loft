import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";
import * as Option from "effect/Option";

import { MarkStore } from "../history/MarkStore.ts";
import { reportKey, ThreadInbox } from "../history/ThreadInbox.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { makeModelChoice } from "./modelChoice.ts";
import { makeOneThread } from "./oneThread.ts";
import { makePosting } from "./posting.ts";
import type { Threads } from "./Threads.ts";

/** What comes to a thread that is there, and what of its answer goes back to the agent or the script that asked. */
export const makeTelling = Effect.gen(function* () {
  const store = yield* ThreadStore;
  const marks = yield* MarkStore;
  const inbox = yield* ThreadInbox;
  const transaction = flow(yield* makeAtomically, orDieAway);
  const { meta, turn } = yield* makeOneThread;
  const { checkThread } = yield* makeModelChoice;
  const { post, reportFor, answered, isForOutside } = yield* makePosting;

  return {
    enqueue: Effect.fn("Threads.enqueue")(function* (id, message) {
      const thread = yield* meta(id);
      if (["user", "automation", "outside", "report", "agent"].includes(message.source)) {
        yield* checkThread(thread, yield* isForOutside(message));
      }
      const { source, key } = message;
      const isThere =
        source === "user" && key !== undefined
          ? Effect.andThen(turn(id), ask(inbox.has(id, key)))
          : Effect.succeed(false);
      // Before anything else, as a message may bring credentials with it, which would be there twice.
      return yield* transaction(Effect.flatMap(isThere, (is) => (is ? Effect.succeed(false) : post(thread, message))));
    }),
    tell: Effect.fn("Threads.tell")(function* (id, { by, text, handed, script, keepsLevel, wake = true, ...key }) {
      yield* turn(id);
      const letter = { text, ...key, ...(wake ? {} : { wake: false as const }) };
      const thread = yield* meta(id);
      const signal = wake || thread.state === "running";
      if ("access" in by) {
        yield* checkThread(thread, true);
        yield* post(thread, { source: "outside", access: by.access, ...letter });
        return signal;
      }
      const { threadId, isAwaited } = by;
      const { title } = yield* meta(threadId);
      const teller = { threadId, title, isAwaited };
      const message = { source: "agent" as const, handed, by: teller, sender: by, script, keepsLevel, ...letter };
      yield* checkThread(thread, yield* isForOutside(message));
      yield* post(thread, message);
      return signal;
    }, transaction),
    report: Effect.fn("Threads.report")(
      function* (asker, messageId, report) {
        // A script of it may just be about to wait for this, or be over.
        yield* turn(asker);
        const thread = Option.getOrUndefined(yield* Effect.option(meta(asker)));
        if (thread === undefined) {
          return undefined;
        }
        const key = reportKey(messageId);
        const script = yield* ask(inbox.scriptFor(messageId, asker));
        if (script === undefined) {
          return { isNew: yield* post(thread, { source: "subagent", report, key }), isForScript: false };
        }
        const ceiling = yield* answered(asker, report.threadId);
        const isNew = yield* ask(inbox.keepFor(asker, yield* reportFor(thread, report), key, script, ceiling));
        yield* ask(store.touch(asker));
        return { isNew, isForScript: true };
      },
      transaction,
      Effect.orDie,
    ),
    answerFor: Effect.fn("Threads.answerFor")(function* (script, asker, { id, parent, startedBy, state }) {
      yield* turn(asker);
      /** What it says last is read where nobody asked it anything, and may be a program's word all the same. */
      const heard = Effect.gen(function* () {
        if (state !== "running") {
          yield* ask(marks.join({ threadId: asker, callId: script }, yield* answered(asker, id)));
        }
        return undefined;
      });
      const isTasked = (parent ?? startedBy)?.threadId === asker;
      const asked = yield* ask(
        inbox.lastAsked(id, asker, isTasked && (parent !== null || startedBy?.isAwaited === true)),
      );
      if (asked === undefined) {
        return yield* heard;
      }
      if (asked.report !== null) {
        const mark = yield* ask(inbox.takeKept(asker, reportKey(asked.id)));
        yield* ask(marks.join({ threadId: asker, callId: script }, mark));
        return asked.report;
      }
      if (!asked.isOpen) {
        return yield* heard;
      }
      yield* ask(inbox.answerTo(asked.id, script));
      return "open";
    }, transaction),
  } satisfies Pick<Threads["Service"], "enqueue" | "tell" | "report" | "answerFor">;
});
