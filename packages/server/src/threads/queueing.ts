import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { Rejected } from "@loft/domain/error";
import { startedAtOnceIn } from "@loft/domain/Settings";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";

import { History } from "../history/History.ts";
import { ThreadInbox } from "../history/ThreadInbox.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import type { Starting } from "../history/ThreadStore.ts";
import { Projects } from "../projects/Projects.ts";
import { makeModelChoice } from "./modelChoice.ts";
import { makeOneThread } from "./oneThread.ts";
import type { Threads } from "./Threads.ts";

/**
 * So many of one agent may wait for their turn, and no more is taken from it. All of them begin without anybody being
 * asked again, so this is what an agent that starts without end can cost.
 */
const MOST_QUEUED = 20;

/** How threads that agents start wait for their turn, as one agent may only have so many at work. */
export const makeQueueing = Effect.fn("makeQueueing")(function* () {
  const store = yield* ThreadStore;
  const inbox = yield* ThreadInbox;
  const history = yield* History;
  const projects = yield* Projects;
  const transaction = flow(yield* makeAtomically(), orDieAway);
  const { meta, turn } = yield* makeOneThread();
  const { checkThread } = yield* makeModelChoice();

  const placesOf = Effect.fnUntraced(function* (asker: Thread.ThreadId, except?: Thread.ThreadId) {
    const most = startedAtOnceIn(yield* projects.settingsOf(yield* meta(asker)));
    return { ...(yield* ask(store.countStarted(asker, except))), most };
  });
  /** The same, and nobody else takes a place from then on until the transaction ends. */
  const holdPlaces = (asker: Thread.ThreadId, except: Thread.ThreadId) =>
    Effect.andThen(turn(asker), placesOf(asker, except));

  return {
    /** Has one that was just made wait for its turn, if there is no place for it. Within a transaction. */
    queueIfFull: Effect.fnUntraced(function* (id: Thread.ThreadId, asker: Thread.ThreadId, by: Starting) {
      const { atWork, queued, most } = yield* holdPlaces(asker, id);
      if (atWork < most && queued === 0) {
        return;
      }
      if (queued >= MOST_QUEUED) {
        return yield* new Rejected({
          reason: { _tag: "Unavailable" },
          detail: `${atWork} threads and projects that you started are at work, and ${queued} more wait for their turn. No more can wait: start this one once some of them are done.`,
        });
      }
      yield* ask(store.queue(id, by));
    }),
    placesOf: (asker: Thread.ThreadId) => placesOf(asker),
    queued: ask(store.queued),
    beginQueued: Effect.fn("Threads.beginQueued")(function* (id, asker) {
      const { atWork, most } = yield* holdPlaces(asker, id);
      if (atWork >= most) {
        return false;
      }
      yield* checkThread(yield* meta(id));
      return yield* ask(store.leaveQueue(id, "running"));
    }, transaction),
    dropQueued: Effect.fn("Threads.dropQueued")(function* ({ id, startedBy }, why) {
      // Take the locks in the same order as beginQueued.
      if (startedBy !== null) {
        yield* turn(startedBy.threadId);
      }
      if (!(yield* ask(store.leaveQueue(id, "idle")))) {
        return false;
      }
      yield* ask(inbox.hold(id));
      if (why !== undefined) {
        yield* history.note(id, { _tag: "Failure", text: why });
        yield* ask(store.setState(id, "failed"));
        yield* ask(store.setUnread(id, true));
      } else {
        yield* ask(store.setState(id, "idle", "stopped"));
      }
      return true;
    }, transaction),
  } satisfies Pick<Threads["Service"], "beginQueued" | "dropQueued" | "queued" | "placesOf"> & {
    readonly queueIfFull: unknown;
  };
});
