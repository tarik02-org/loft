import { refOf } from "@loft/domain/Equipment";
import { zonesInRow } from "@loft/domain/Zones";
import { useEquipment, useZones } from "@loft/plugin/client/known";
import type { Connectable, ConnectionsKnownProps } from "@loft/plugin/web/Connections";
import { FileTextIcon, ServerIcon } from "lucide-react";

import type { Host } from "../Host.ts";
import { describeRow } from "../client/hostRows.ts";
import type { HostRow } from "../client/hostRows.ts";
import { useHostList, useHosts } from "../client/hosts.ts";
import { PLUGIN } from "../topics.ts";

/** What the line about a row has: its zones where they are not all, and where settings say another level. */
export function useDescribing(hosts: ReadonlyArray<Host>) {
  const zones = useZones();
  const { whereElse } = useEquipment();
  return (row: HostRow) =>
    describeRow(
      hosts,
      row,
      row._tag === "Group" ? [] : [...zonesInRow(row.host.zones, zones), whereElse(PLUGIN, row.host.id)],
    );
}

export const CONFIG = "config";

const OFFERED: ReadonlyArray<Connectable> = [
  { key: "host", title: "SSH host", icon: ServerIcon },
  { key: CONFIG, title: "Import from ~/.ssh/config", icon: FileTextIcon },
];

export function HostsKnown({ children }: ConnectionsKnownProps) {
  const hosts = useHosts();
  const { data } = useHostList();
  const describe = useDescribing(hosts);
  return children({
    connected: data?.map((host) => ({
      key: host.id,
      title: host.name,
      detail: describe({ _tag: "Host", host }),
      inZones: host.zones,
      words: `${refOf(PLUGIN, host.name)} ${host.group ?? ""}`,
    })),
    offered: OFFERED,
  });
}
