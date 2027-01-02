import type { ConnectionStatuses } from "@loft/domain/ConnectionStatus";
import type { ThreadId } from "@loft/domain/Thread";
import type { NonEmptyReadonlyArray } from "effect/Array";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Cluster, ClusterId, ClusterProblem, ClusterWay, FoundCluster, SaveCluster } from "../Cluster.ts";
import type { ClusterApi } from "./api/ClusterApi.ts";
import type { KindOf } from "./api/discovery.ts";
import type { ClusterRefusal } from "./api/refusal.ts";

/** A cluster, as one works with it. */
export interface Reached {
  readonly cluster: Cluster;
  readonly api: ClusterApi;
  /** What kinds it has, as it was known a moment ago. */
  readonly kinds: Effect.Effect<ReadonlyArray<KindOf>, ClusterRefusal>;
  /** The same as it is now. */
  readonly freshKinds: Effect.Effect<ReadonlyArray<KindOf>, ClusterRefusal>;
}

/** The clusters that a person has connected, and the way to each. */
export class Clusters extends Context.Service<
  Clusters,
  {
    readonly list: Effect.Effect<ReadonlyArray<Cluster>>;
    /** What a cluster can be reached through. */
    readonly ways: Effect.Effect<ReadonlyArray<ClusterWay>>;
    /** Keeps it once it has answered with the token. */
    readonly save: (cluster: SaveCluster, newId?: string) => Effect.Effect<Cluster, ClusterProblem>;
    readonly remove: (id: ClusterId) => Effect.Effect<void>;
    readonly readConfig: (text: string) => Effect.Effect<NonEmptyReadonlyArray<FoundCluster>, ClusterProblem>;
    /** Nothing where it is gone or turned off. Whether a thread may use it, its equipment says. */
    readonly reach: (id: ClusterId, threadId?: ThreadId) => Effect.Effect<Reached | undefined>;
    readonly statuses: Effect.Effect<ConnectionStatuses>;
    /** Asks how it does, unless that is known. */
    readonly look: (id: ClusterId, isAnew: boolean) => Effect.Effect<void>;
  }
>()("@loft/plugin-kubernetes/server/Clusters") {}
