import { Equipment } from "@loft/plugin/server/Equipment";
import * as Effect from "effect/Effect";

import { PLUGIN } from "../topics.ts";
import { Clusters } from "./Clusters.ts";

/** What threads can work with. */
export const clusterInstances = Equipment.addMade(
  Effect.map(Clusters, ({ list }) => ({
    list: Effect.map(list, (all) =>
      all.map(({ id, name, about, address, credential, zones }) => ({
        kind: PLUGIN,
        kindName: "Kubernetes cluster",
        name,
        about: about === "" ? `A Kubernetes cluster at ${new URL(address).host}` : about,
        credential,
        zones,
        problem: null,
        row: id,
      })),
    ),
  })),
);
