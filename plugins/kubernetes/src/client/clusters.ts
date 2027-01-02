import { asking } from "@loft/plugin/client/ask";
import { usePluginChange } from "@loft/plugin/client/change";
import { useLook, useStatuses } from "@loft/plugin/client/connectionStatus";
import { clientOf } from "@loft/plugin/client/OtherHalf";
import { makePluginContext } from "@loft/plugin/client/shared";
import { STATUSES } from "@loft/plugin/statuses";
import { useQuery } from "@tanstack/react-query";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Cluster, ClusterId, ClusterWay, SaveCluster } from "../Cluster.ts";
import { KubernetesRpcs, SENT_AGAIN } from "../KubernetesRpcs.ts";
import { PLUGIN, TOPICS } from "../topics.ts";
import type { WatchId } from "../Watch.ts";

export const makeClient = clientOf(KubernetesRpcs, SENT_AGAIN);

/** What the plugin knows here, for whatever draws it. */
export class Client extends Context.Service<Client, Effect.Success<typeof makeClient>>()("kubernetes/Client") {}

const { within, useShared: useClient } = makePluginContext<Client["Service"]>();
export { within };

const NO_CLUSTERS: ReadonlyArray<Cluster> = [];
const NO_WAYS: ReadonlyArray<ClusterWay> = [];

/** All of them, with why they are not known. */
export function useClusterList() {
  const client = useClient();
  return useQuery({
    queryKey: [PLUGIN, TOPICS.clusters],
    staleTime: Infinity,
    queryFn: asking(() => client.clusters()),
  });
}
export const useClusters = (): ReadonlyArray<Cluster> => useClusterList().data ?? NO_CLUSTERS;

/** What clusters can be reached through, as it is now: other plugins have it, and tell nothing of it here. */
export function useWays(): ReadonlyArray<ClusterWay> {
  const client = useClient();
  return useQuery({ queryKey: [PLUGIN, "ways"], queryFn: asking(() => client.ways()) }).data ?? NO_WAYS;
}

export function useClusterStatuses() {
  const client = useClient();
  return useStatuses(PLUGIN, () => client.statuses());
}
/** Has the server ask a cluster that nothing is known of yet. */
export function useLookAt(id: ClusterId) {
  const client = useClient();
  useLook(PLUGIN, id, () => client.look({ id, isAnew: false }));
}
export function useLookAgain() {
  const client = useClient();
  return usePluginChange([PLUGIN, STATUSES], (id: ClusterId) => client.look({ id, isAnew: true }));
}

export function useSaveCluster() {
  const client = useClient();
  return usePluginChange([PLUGIN], ({ newId, ...cluster }: SaveCluster & { readonly newId: string }) =>
    client.saveCluster({ ...cluster, newId }),
  );
}
export function useRemoveCluster() {
  const client = useClient();
  return usePluginChange([PLUGIN], (id: ClusterId) => client.removeCluster({ id }));
}
/** Reads a kubeconfig, and keeps nothing of it. */
export function useReadConfig() {
  const client = useClient();
  return (text: string) => client.readConfig({ text });
}
export function useStopWatching() {
  const client = useClient();
  return usePluginChange([PLUGIN, TOPICS.watches], (id: WatchId) => client.stopWatching({ id }));
}
