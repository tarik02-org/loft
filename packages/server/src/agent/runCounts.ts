import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Metric from "effect/Metric";

/** Knows which threads something goes on for. The gauge has how many these are. */
export const makeRunCounts = (gauge?: Metric.Gauge<number>) => {
  const counts = new Map<Thread.ThreadId, number>();
  const add = (id: Thread.ThreadId, more: number) =>
    Effect.suspend(() => {
      const before = counts.size;
      const count = (counts.get(id) ?? 0) + more;
      if (count === 0) {
        counts.delete(id);
      } else {
        counts.set(id, count);
      }
      return gauge === undefined || counts.size === before ? Effect.void : Metric.modify(gauge, counts.size - before);
    });
  return {
    has: (id: Thread.ThreadId) => counts.has(id),
    /** Counts an effect for as long as it runs. */
    during:
      (id: Thread.ThreadId) =>
      <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.acquireUseRelease(
          add(id, 1),
          () => effect,
          () => add(id, -1),
        ),
  };
};
