import { ask } from "@loft/database/Store";
import { isStillAtWork } from "@loft/domain/WaitsFor";
import * as ErrorText from "@loft/utils/ErrorText";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { KnownSecrets } from "../secrets/KnownSecrets.ts";
import type { EngineMissing } from "../engines/EngineSessions.ts";
import { Subscriptions } from "../events/Subscriptions.ts";
import { History } from "../history/History.ts";
import { beginsTurn, pending, ThreadInbox } from "../history/ThreadInbox.ts";
import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { Threads } from "../threads/Threads.ts";
import { finishedIn } from "../threads/lastWord.ts";
import { Waiting } from "../threads/Waiting.ts";
import { isTasked } from "./role.ts";
import { LiveThreads } from "./LiveThreads.ts";
import { Subagents } from "./Subagents.ts";

/** How runs end: what the thread shows then, and who hears of it. Of several, the last one on a session says so. */
export const makeRunEnds = Effect.fn("makeRunEnds")(function* (isWorking: (id: Thread.ThreadId) => boolean) {
  const liveThreads = yield* LiveThreads;
  const subagents = yield* Subagents;
  const subscriptions = yield* Subscriptions;
  const threads = yield* Threads;
  const waits = yield* Waiting;
  const inbox = yield* ThreadInbox;
  const events = yield* ThreadEvents;
  const history = yield* History;
  const { hide } = yield* KnownSecrets;

  const sayState = (id: Thread.ThreadId, state: Thread.ThreadState) =>
    Effect.andThen(events.publish({ _tag: "State", threadId: id, state }), liveThreads.works(id, state === "running"));
  const setState = (id: Thread.ThreadId, state: Thread.ThreadState) =>
    Effect.andThen(threads.setState(id, state), sayState(id, state));

  /** Reported first: a server that stops in between finds the thread running, and reports the same again. */
  const report = Effect.fnUntraced(function* (id: Thread.ThreadId, state: "idle" | "failed") {
    if (state === "failed") {
      yield* history.giveUp(id);
    }
    const thread = yield* Effect.orDie(threads.meta(id));
    const hasFailed = state === "failed";
    const answered = yield* subagents.report(thread, hasFailed);
    if (answered) {
      yield* subscriptions.ended(thread, hasFailed);
    }
    return { thread, answered };
  });
  /**
   * The same for those at rest that have still to answer somebody: what they waited for may be gone without having woken
   * them, or take too long.
   */
  const reportWaiting = Effect.gen(function* () {
    const waiting = yield* ask(inbox.unanswered());
    for (const id of new Set(waiting.map(({ threadId }) => threadId))) {
      const thread = Option.getOrUndefined(yield* Effect.option(threads.meta(id)));
      if (thread !== undefined && thread.state !== "running" && thread.queuedAt === undefined) {
        yield* report(id, thread.state);
      }
    }
  });
  const giveUp = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    // Another run may do better, and says how it ended.
    if (!isWorking(id)) {
      yield* report(id, "failed");
    }
    // Also after that, which takes a while.
    if (!isWorking(id)) {
      yield* setState(id, "failed");
    }
  });
  const resultOf = Effect.fnUntraced(function* (
    thread: Pick<Thread.Thread, "id" | "parent" | "startedBy">,
    ended: "done" | "failed" | "idle" | "stopped",
  ) {
    if (ended !== "done") {
      return ended === "stopped" ? ("stopped" as const) : undefined;
    }

    if (isTasked(thread)) {
      const [last] = yield* history.itemsBefore(thread.id, Number.MAX_SAFE_INTEGER, {
        kinds: ["User", "Wake", "Assistant"],
        most: 1,
      });
      if (last?.content._tag !== "Assistant" || last.content.toolCalls.length === 0) {
        return undefined;
      }
      const word = finishedIn([last, ...(yield* history.itemsAfter(thread.id, last.position))]);
      return word?.state === "blocked" || word?.state === "done" ? word.state : undefined;
    }
    return yield* waits.of(thread.id).pipe(
      Effect.map((all) => (isStillAtWork(all) ? undefined : ("done" as const))),
      Effect.catchDefect((defect) =>
        Effect.as(Effect.logWarning("Could not check for unfinished work", { threadId: thread.id, defect }), undefined),
      ),
    );
  });

  /** Answers whether there is nothing left to do for a run. */
  const end = Effect.fnUntraced(function* (id: Thread.ThreadId, ended: "done" | "failed" | "idle" | "stopped") {
    const state = ended === "failed" ? "failed" : "idle";
    // A later run took a message this one did not see, and says how it ended.
    if (isWorking(id)) {
      return true;
    }
    if ((yield* pending(inbox, id)).some(beginsTurn)) {
      return false;
    }
    const { thread, answered } = yield* report(id, state);
    const result = !answered && ended === "done" ? undefined : yield* resultOf(thread, ended);
    const isAtRest = yield* threads.rest(id, state, () => isWorking(id), result);
    if (isAtRest) {
      yield* sayState(id, state);
    }
    return isAtRest || isWorking(id);
  });

  /** Nothing runs the thread's agent now. Said once, however often it is tried. */
  const sayMissing = Effect.fnUntraced(function* (id: Thread.ThreadId, { text }: EngineMissing) {
    const [last] = (yield* history.itemsAround(id, Number.MAX_SAFE_INTEGER, 1)).slice(-1);
    if (last?.content._tag !== "Failure" || last.content.text !== text) {
      yield* history.note(id, { _tag: "Failure", text });
    }
    yield* setState(id, "running");
    yield* giveUp(id);
  });

  /** The thread says why, as its person may not see the log. What broke the run may refuse this too. */
  const sayBroke = Effect.fnUntraced(
    function* (id: Thread.ThreadId, error: unknown) {
      if (!isWorking(id)) {
        yield* history.note(id, {
          _tag: "Failure",
          text: `Loft itself broke here, not the agent: ${hide(ErrorText.of(ErrorText.causesOf(error).at(-1) ?? error))}`,
        });
      }
    },
    Effect.catchDefect((defect) => Effect.logWarning("A thread could not be told why its run broke", { defect })),
  );

  return { setState, sayState, giveUp, end, sayMissing, sayBroke, reportWaiting };
});
