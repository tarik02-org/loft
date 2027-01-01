import { ask } from "@loft/database/Store";
import type { NotFound } from "@loft/domain/error";
import type * as Thread from "@loft/domain/Thread";
import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";

import { Changes } from "../changes/Changes.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { Stopping } from "../site/Stopping.ts";
import { AgentSessions } from "./AgentSessions.ts";
import { LeftCalls } from "./LeftCalls.ts";
import type { ThreadRuns } from "./threadRuns.ts";

/** Without a word: a server that dies says none. */
const LOOK_AGAIN = Duration.seconds(5);

/** Goes on with what was left: by a process before this one, or by another server. */
export const makeLeftWork = Effect.fn("makeLeftWork")(function* (
  runs: Pick<ThreadRuns, "wake" | "isRunning" | "isWorking">,
) {
  const threadStore = yield* ThreadStore;
  const sessions = yield* AgentSessions;
  const leftCalls = yield* LeftCalls;
  const { server } = yield* Changes;
  const { isStopping } = yield* Stopping;
  const takingUp = yield* FiberMap.make<Thread.ThreadId>();
  const news = yield* Queue.sliding<void>(1);

  /**
   * Nothing is said to the agent yet of calls that a process before this one left. Another server may still be at them,
   * and give them away when it stops.
   */
  const takeUp = (id: Thread.ThreadId): Effect.Effect<void, NotFound> =>
    sessions.takeUp(id).pipe(
      Effect.catchTag("LeaseLost", () =>
        Effect.gen(function* () {
          yield* sessions.free(id);
          if ((yield* leftCalls.unknown).has(id)) {
            yield* takeUp(id);
          }
        }),
      ),
      // The next start tries again.
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterruptsOnly(cause),
        (cause) => Effect.logWarning("Calls that go on were not taken up", { cause }),
      ),
    );
  /** With threads that have work, and with calls that go on beside the agents of some. */
  const goOnWith = Effect.fnUntraced(function* (left: {
    readonly work: ReadonlyArray<Thread.ThreadId>;
    readonly calls: Iterable<Thread.ThreadId>;
  }) {
    yield* Effect.forEach(left.work, runs.wake, { discard: true });
    yield* Effect.forEach(left.calls, (id) => FiberMap.run(takingUp, id, takeUp(id), { onlyIfMissing: true }), {
      discard: true,
    });
  });

  /** A new inbox entry can miss its wake even while the same server keeps the lease. */
  const tried = new Map<Thread.ThreadId, string>();
  const scanning = yield* Semaphore.make(1);

  /** With what another server gave away, or left without a word. */
  const goOnForOthers = Effect.gen(function* () {
    const left = isStopping() ? [] : yield* ask(threadStore.leftBehind(server));
    const remaining = new Set(left.map(({ id }) => id));
    for (const id of tried.keys()) {
      if (!remaining.has(id)) {
        tried.delete(id);
      }
    }
    if (left.length === 0) {
      return;
    }
    const unknown = yield* leftCalls.unknown;
    const found = left.flatMap(({ id, epoch, newest, isUnfinished }) => {
      const attempt = `${epoch}:${newest}`;
      const hasWork = isUnfinished && !runs.isRunning(id);
      const hasCalls = unknown.has(id);
      return (hasWork || hasCalls) && tried.get(id) !== attempt ? [{ id, attempt, hasWork, hasCalls }] : [];
    });
    found.forEach(({ id, attempt }) => tried.set(id, attempt));
    yield* goOnWith({
      work: found.flatMap(({ id, hasWork }) => (hasWork ? [id] : [])),
      calls: found.flatMap(({ id, hasCalls }) => (hasCalls ? [id] : [])),
    });
  }).pipe(Semaphore.withPermits(scanning, 1));

  return {
    /** With all that is unfinished, whoever left it. */
    goOn: Effect.gen(function* () {
      const unfinished = yield* ask(threadStore.unfinished);
      yield* goOnWith({
        work: unfinished.filter((id) => !runs.isWorking(id)),
        calls: yield* leftCalls.unknown,
      });
    }),
    goOnForOthers,
    /** Another server may have given something away. */
    look: Effect.asVoid(Queue.offer(news, undefined)),
    /** Looks for what others left for as long as it goes on: after a word at once, or now and then. */
    watch: Queue.take(news).pipe(
      Effect.timeoutOption(LOOK_AGAIN),
      // BOUNDARY: A failed recovery pass must not stop the watcher for calls left by other servers.
      Effect.andThen(Effect.ignoreCause(goOnForOthers, { log: "Debug" })),
      Effect.forever,
    ),
  };
});
