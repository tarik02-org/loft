import { ConnectionStatuses } from "@loft/domain/ConnectionStatus";
import { made } from "@loft/domain/newId";
import type { SentAgain } from "@loft/domain/sentAgain";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { Cluster, ClusterId, ClusterProblem, ClusterWay, FoundCluster, SaveCluster } from "./Cluster.ts";
import { WatchId } from "./Watch.ts";

/** What the app asks. */
export class KubernetesRpcs extends RpcGroup.make(
  Rpc.make("clusters", { success: Schema.Array(Cluster) }),
  /** Keeps it if it answers and takes the token. */
  Rpc.make("saveCluster", { payload: { ...made, ...SaveCluster.fields }, success: Cluster, error: ClusterProblem }),
  Rpc.make("removeCluster", { payload: { id: ClusterId } }),
  Rpc.make("ways", { success: Schema.Array(ClusterWay) }),
  /** What a kubeconfig says of clusters, the one that it uses first. Nothing of it is kept. */
  Rpc.make("readConfig", {
    payload: { text: Schema.String },
    success: Schema.NonEmptyArray(FoundCluster),
    error: ClusterProblem,
  }),
  Rpc.make("statuses", { success: ConnectionStatuses }),
  /** Asks the cluster how it does, which `statuses` says then. */
  Rpc.make("look", { payload: { id: ClusterId, isAnew: Schema.Boolean } }),
  /** Lets a thread rest that waits for something there. */
  Rpc.make("stopWatching", { payload: { id: WatchId } }),
) {}

/** Why it does no harm to send each once more. */
export const SENT_AGAIN = {
  clusters: "read",
  saveCluster: "once",
  removeCluster: "gone",
  ways: "read",
  readConfig: "read",
  statuses: "read",
  look: "read",
  stopWatching: "gone",
} as const satisfies Record<string, SentAgain>;
