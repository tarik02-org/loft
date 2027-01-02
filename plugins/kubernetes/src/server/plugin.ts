import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Layer from "effect/Layer";
import * as Digest from "effect/crypto/Digest";

import { KubernetesRpcs } from "../KubernetesRpcs.ts";
import { PLUGIN } from "../topics.ts";
import { ClustersLive } from "./ClustersLive.ts";
import { ClusterStoreLive } from "./ClusterStoreLive.ts";
import { clusterInstances } from "./equipment.ts";
import { handlers } from "./handlers.ts";
import { migrations, topics } from "./migrations.ts";
import { tools } from "./tools.ts";
import { waiting } from "./waiting.ts";
import { WatchesLive } from "./WatchesLive.ts";
import { WatchStoreLive } from "./WatchStoreLive.ts";

/** Kubernetes clusters for agents: what is wrong there, and what they may change. */
export const kubernetesPlugin = ServerPlugin.make({
  id: PLUGIN,
  name: "Kubernetes",
  description: "Your Kubernetes clusters, for agents that find what is wrong and fix it.",
  tables: { migrations, topics },
  layer: Layer.mergeAll(clusterInstances, tools, waiting, Layer.provide(answers(KubernetesRpcs), handlers)).pipe(
    Layer.provideMerge(WatchesLive),
    Layer.provideMerge(ClustersLive),
    Layer.provideMerge(Layer.merge(ClusterStoreLive, WatchStoreLive)),
    Layer.provide(Digest.layerWebCrypto),
  ),
});

export default kubernetesPlugin;
