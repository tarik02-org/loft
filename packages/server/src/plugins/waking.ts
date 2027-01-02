import { makeAtomically, orDieAway } from "@loft/database/Store";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";

import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { ThreadWakes } from "../threads/ThreadWakes.ts";

/** Wakes the agents of threads that plugins have put a message into. */
export const makeWaking = Effect.fn("makeWaking")(function* () {
  const events = yield* ThreadEvents;
  const { wake } = yield* ThreadWakes;
  const sql = yield* SqlClient.SqlClient;
  const atomically = yield* makeAtomically();
  /** Threads with a message to read. One that is lost with the process is found when the next starts. */
  const toWake = yield* Queue.unbounded<ThreadId>();
  yield* Queue.take(toWake).pipe(
    Effect.flatMap((id) =>
      // What somebody else wrote waits for a turn of its own, which is only looked for once a minute unless this is said.
      Effect.andThen(wake(id), events.publish({ _tag: "Wakes" })).pipe(
        // The others are to be woken all the same.
        Effect.catchDefect((defect) => Effect.logError("A thread was not woken", { threadId: id, defect })),
      ),
    ),
    Effect.forever,
    Effect.forkScoped,
  );

  /** Within a transaction of its own, so that nothing is left of a thread that could not be begun. */
  return <E>(work: Effect.Effect<ThreadId, E>) =>
    work.pipe(
      Effect.tap((id) => sql.afterCommit(Queue.offer(toWake, id))),
      atomically,
      orDieAway,
    );
});
export type Asked = Effect.Success<ReturnType<typeof makeWaking>>;
