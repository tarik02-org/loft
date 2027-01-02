import { NOTHING_KNOWN } from "@loft/domain/ConnectionStatus";
import { refOf } from "@loft/domain/Equipment";
import { zonesInRow } from "@loft/domain/Zones";
import { useEquipment, useZones } from "@loft/plugin/client/known";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import type { Connectable, ConnectionsKnownProps } from "@loft/plugin/web/Connections";
import { FileTextIcon, ShipWheelIcon } from "lucide-react";

import type { Cluster } from "../Cluster.ts";
import { useClusterList, useClusterStatuses, useWays } from "../client/clusters.ts";
import { PLUGIN } from "../topics.ts";

/** What the line about one has: where it is, and its zones where they are not all. */
export function useDescribing() {
  const zones = useZones();
  const ways = useWays();
  const { whereElse } = useEquipment();
  return ({ id, address, about, way, zones: own }: Cluster): string => {
    const through = ways.find((one) => one.id === way)?.name;
    return [
      new URL(address).host,
      through === undefined ? undefined : `through ${through}`,
      ...zonesInRow(own, zones),
      whereElse(PLUGIN, id),
      about,
    ]
      .filter((part) => part !== undefined && part !== "")
      .join(" · ");
  };
}

/** How one does, or that it is off. */
export function useStatusOf() {
  const statusOf = useClusterStatuses();
  const { statusOf: orOff } = useTurnedOff(PLUGIN);
  return ({ id }: Cluster) => orOff(id, statusOf(id) ?? NOTHING_KNOWN);
}

export const KUBECONFIG = "kubeconfig";

const OFFERED: ReadonlyArray<Connectable> = [
  { key: "cluster", title: "Kubernetes cluster", icon: ShipWheelIcon },
  { key: KUBECONFIG, title: "From a kubeconfig", icon: FileTextIcon },
];

export function ClustersKnown({ children }: ConnectionsKnownProps) {
  const { data } = useClusterList();
  const describe = useDescribing();
  const statusOf = useStatusOf();
  return children({
    connected: data?.map((cluster) => ({
      key: cluster.id,
      title: cluster.name,
      detail: describe(cluster),
      inZones: cluster.zones,
      state: statusOf(cluster).state,
      words: refOf(PLUGIN, cluster.name),
    })),
    offered: OFFERED,
  });
}
