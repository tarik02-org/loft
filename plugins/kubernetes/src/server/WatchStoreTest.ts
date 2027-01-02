import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { Watch, WatchId } from "../Watch.ts";
import { WatchStore } from "./WatchStore.ts";

const sameOf = ({ threadId, clusterId, group, kind, namespace, name }: Omit<Watch, "count" | "problem">) =>
  JSON.stringify([threadId, clusterId, group, kind, namespace, name]);

/** `WatchStore` in memory. What goes with a thread or a cluster is only in `watchStoreLive.test.ts`. */
export const WatchStoreTest = Layer.effect(
  WatchStore,
  Effect.sync(() => {
    const watches = new Map<WatchId, Watch>();
    const change = (id: WatchId, next: (watch: Watch) => Watch) =>
      Effect.sync(() => {
        const watch = watches.get(id);
        if (watch !== undefined) {
          watches.set(id, next(watch));
        }
      });
    return WatchStore.of({
      list: (threads) =>
        Effect.sync(() =>
          [...watches.values()]
            .filter(({ threadId }) => threads === undefined || threads.includes(threadId))
            .toSorted((one, other) => one.since - other.since),
        ),
      put: (watch) =>
        Effect.sync(() => {
          for (const one of [...watches.values()].filter((other) => sameOf(other) === sameOf(watch))) {
            watches.delete(one.id);
          }
          watches.set(watch.id, { ...watch, count: 0, problem: null });
        }),
      told: (id, count, told) =>
        change(id, (watch) => (watch.count === count ? { ...watch, told, count: count + 1 } : watch)),
      recovered: (id) => change(id, (watch) => ({ ...watch, told: "ready" })),
      trouble: (ids, problem) =>
        Effect.forEach(ids, (id) => change(id, (watch) => ({ ...watch, problem })), { discard: true }),
      remove: (id) => Effect.sync(() => void watches.delete(id)),
    });
  }),
);
