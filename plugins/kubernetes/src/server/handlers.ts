import * as Effect from "effect/Effect";

import { KubernetesRpcs } from "../KubernetesRpcs.ts";
import { Clusters } from "./Clusters.ts";
import { Watches } from "./Watches.ts";

/** What the app is answered. */
export const handlers = KubernetesRpcs.toLayer(
  Effect.gen(function* () {
    const { list, look, readConfig, remove, save, statuses, ways } = yield* Clusters;
    const { stop } = yield* Watches;
    return KubernetesRpcs.of({
      clusters: () => list,
      saveCluster: ({ newId, ...cluster }) => save(cluster, newId),
      removeCluster: ({ id }) => remove(id),
      ways: () => ways,
      readConfig: ({ text }) => readConfig(text),
      statuses: () => statuses,
      look: ({ id, isAnew }) => look(id, isAnew),
      stopWatching: ({ id }) => stop(id),
    });
  }),
);
