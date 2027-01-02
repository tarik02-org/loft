import * as Effect from "effect/Effect";

import { KubernetesRpcs } from "../KubernetesRpcs.ts";
import { Clusters } from "./Clusters.ts";
import { Watches } from "./Watches.ts";

/** What the app is answered. */
export const handlers = KubernetesRpcs.toLayer(
  Effect.map(Effect.all([Clusters, Watches]), ([clusters, watches]) =>
    KubernetesRpcs.of({
      clusters: () => clusters.list,
      saveCluster: ({ newId, ...cluster }) => clusters.save(cluster, newId),
      removeCluster: ({ id }) => clusters.remove(id),
      ways: () => clusters.ways,
      readConfig: ({ text }) => clusters.readConfig(text),
      statuses: () => clusters.statuses,
      stopWatching: ({ id }) => watches.stop(id),
      look: ({ id, isAnew }) => clusters.look(id, isAnew),
    }),
  ),
);
