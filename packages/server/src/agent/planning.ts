import type * as Thread from "@loft/domain/Thread";
import type { LeaseLost } from "@loft/engine/Engine";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

import { EngineSessions } from "../engines/EngineSessions.ts";
import type { ThreadMeta } from "../history/ThreadStore.ts";
import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { HandoverStopped } from "./AgentSessions.ts";

/** Plans sessions. What that asks of a model, to hand a conversation over, is shown, and ends with a stop. */
export const makePlanning = Effect.fn("makePlanning")(function* () {
  const engineSessions = yield* EngineSessions;
  const events = yield* ThreadEvents;
  /** Threads whose conversation is just handed over, with a way to stop that. */
  const handing = new Map<Thread.ThreadId, Deferred.Deferred<never, HandoverStopped>>();
  return {
    plan: Effect.fnUntraced(function* (thread: ThreadMeta, guard: Effect.Effect<void, LeaseLost>) {
      const { id } = thread;
      const stopped = yield* Deferred.make<never, HandoverStopped>();
      const showing = (handover: Thread.Live["handover"]) =>
        Effect.andThen(
          Effect.sync(() => (handover === undefined ? handing.delete(id) : handing.set(id, stopped))),
          events.publish({
            _tag: "Live",
            threadId: id,
            live: { partial: null, tools: [], ...(handover === undefined ? {} : { handover }) },
          }),
        );
      return yield* Effect.raceFirst(engineSessions.plan(thread, showing, guard), Deferred.await(stopped));
    }),
    /** What stops the handing over of a thread, if it is at that. */
    stopOf: (id: Thread.ThreadId): Effect.Effect<void> | undefined => {
      const stopped = handing.get(id);
      return stopped && Effect.asVoid(Deferred.fail(stopped, new HandoverStopped({})));
    },
  };
});
export type Planning = Effect.Success<ReturnType<typeof makePlanning>>;
