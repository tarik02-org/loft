import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { Cluster, ClusterId } from "../Cluster.ts";
import { ClusterStore } from "./ClusterStore.ts";

/** `ClusterStore` in memory. What goes with a zone is only in `clusterStoreLive.test.ts`. */
export const ClusterStoreTest = Layer.effect(
  ClusterStore,
  Effect.sync(() => {
    const clusters = new Map<ClusterId, Cluster>();
    return ClusterStore.of({
      all: Effect.sync(() =>
        [...clusters.values()].toSorted((one, other) => (one.name.toLowerCase() < other.name.toLowerCase() ? -1 : 1)),
      ),
      put: (cluster) =>
        Effect.suspend(() => {
          const isTaken = [...clusters.values()].some(
            ({ id, name }) => id !== cluster.id && name.toLowerCase() === cluster.name.toLowerCase(),
          );
          if (isTaken) {
            return Effect.die(new Error("There is one of this name already"));
          }
          clusters.set(cluster.id, cluster);
          return Effect.void;
        }),
      remove: (id) => Effect.sync(() => void clusters.delete(id)),
    });
  }),
);
