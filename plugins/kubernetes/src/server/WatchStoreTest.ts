import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";

import type { NewWatch, Watch, WatchId } from "../Watch.ts";
import { WatchStore } from "./WatchStore.ts";

const sameOf = ({ threadId, clusterId, group, kind, namespace, name }: NewWatch) => ({
  threadId,
  clusterId,
  group,
  kind,
  namespace,
  name,
});

/** `WatchStore` in memory. What goes with a thread or a cluster is only in `storesLive.test.ts`. */
const makeWatchStoreTest = Effect.fn("makeWatchStoreTest")(function* () {
  const watches = yield* Effect.sync(() => new Map<WatchId, Watch>());
  const change = (id: WatchId, next: (watch: Watch) => Watch) =>
    Effect.sync(() => {
      const watch = watches.get(id);
      if (watch !== undefined) {
        watches.set(id, next(watch));
      }
    });

  const list = (threads?: ReadonlyArray<ThreadId>) =>
    Effect.sync(() =>
      [...watches.values()]
        .filter(({ threadId }) => threads === undefined || threads.includes(threadId))
        .toSorted((one, other) => one.since - other.since),
    );
  const put = (watch: NewWatch) =>
    Effect.sync(() => {
      for (const one of [...watches.values()].filter((other) => Equal.equals(sameOf(other), sameOf(watch)))) {
        watches.delete(one.id);
      }
      watches.set(watch.id, { ...watch, count: 0, problem: null });
    });
  const failed = (id: WatchId, count: number) =>
    change(id, (watch) => (watch.count === count ? { ...watch, told: "failed", count: count + 1 } : watch));
  const recovered = (id: WatchId) => change(id, (watch) => ({ ...watch, told: "ready" }));
  const trouble = (ids: ReadonlyArray<WatchId>, problem: string | null) =>
    Effect.forEach(ids, (id) => change(id, (watch) => ({ ...watch, problem })), { discard: true });
  const remove = (id: WatchId) => Effect.sync(() => void watches.delete(id));

  return WatchStore.of({ list, put, failed, recovered, trouble, remove });
});

export const WatchStoreTest = Layer.effect(WatchStore, makeWatchStoreTest());
