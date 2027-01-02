import type { ThreadId } from "@loft/domain/Thread";
import { Threads } from "@loft/plugin/server/Threads";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type { TabRef } from "../Browser.ts";

const isSame = (one: TabRef, other: TabRef) => one.id === other.id && one.tab === other.tab;

/**
 * In which tabs agents work, until the turn ends in which they were there. It is only in memory: the turns that go on are
 * those of this server.
 */
export const makeAtWork = Effect.fn("makeAtWork")(function* () {
  const { settled } = yield* Threads;
  const all = yield* SubscriptionRef.make<ReadonlyMap<ThreadId, ReadonlyArray<TabRef>>>(new Map());
  yield* settled.pipe(
    Stream.runForEach((ended) =>
      SubscriptionRef.update(all, (before) =>
        before.has(ended) ? new Map([...before].filter(([id]) => id !== ended)) : before,
      ),
    ),
    Effect.forkScoped({ startImmediately: true }),
  );
  return {
    note: (threadId: ThreadId, tab: TabRef) =>
      SubscriptionRef.update(all, (before) => {
        const its = before.get(threadId) ?? [];
        return its.some((one) => isSame(one, tab)) ? before : new Map(before).set(threadId, [...its, tab]);
      }),
    /** As they are now, and whenever they are others. */
    tabs: SubscriptionRef.changes(all).pipe(
      Stream.changes,
      Stream.map((now) => [...now.values()].flat()),
    ),
  };
});
