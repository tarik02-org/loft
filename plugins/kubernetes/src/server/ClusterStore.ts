import type { Stored } from "@loft/database/Store";
import * as Context from "effect/Context";

import type { Cluster, ClusterId } from "../Cluster.ts";

/** The clusters that a person has connected. */
export class ClusterStore extends Context.Service<
  ClusterStore,
  {
    /** By their names. */
    readonly all: Stored<ReadonlyArray<Cluster>>;
    /** Adds it, or puts it in the place of the one with its ID. */
    readonly put: (cluster: Cluster) => Stored<void>;
    readonly remove: (id: ClusterId) => Stored<void>;
  }
>()("@loft/plugin-kubernetes/server/ClusterStore") {}
