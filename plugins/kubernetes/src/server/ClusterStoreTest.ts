import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { Cluster, ClusterId } from "../Cluster.ts";
import { ClusterStore } from "./ClusterStore.ts";

/** `ClusterStore` in memory. What goes with a zone is only in `storesLive.test.ts`. */
const makeClusterStoreTest = Effect.fn("makeClusterStoreTest")(function* () {
  const clusters = yield* Effect.sync(() => new Map<ClusterId, Cluster>());

  const all = Effect.sync(() =>
    [...clusters.values()].toSorted((one, other) => (one.name.toLowerCase() < other.name.toLowerCase() ? -1 : 1)),
  );
  const put = Effect.fnUntraced(function* (cluster: Cluster) {
    const isTaken = (yield* all).some(
      ({ id, name }) => id !== cluster.id && name.toLowerCase() === cluster.name.toLowerCase(),
    );
    if (isTaken) {
      return yield* Effect.die(new Error("There is one of this name already"));
    }
    clusters.set(cluster.id, cluster);
    return undefined;
  });
  const remove = (id: ClusterId) => Effect.sync(() => void clusters.delete(id));

  return ClusterStore.of({ all, put, remove });
});

export const ClusterStoreTest = Layer.effect(ClusterStore, makeClusterStoreTest());
