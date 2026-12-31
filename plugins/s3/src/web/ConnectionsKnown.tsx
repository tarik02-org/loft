import { refOf } from "@loft/domain/Equipment";
import { zonesInRow } from "@loft/domain/Zones";
import { useEquipment, useZones } from "@loft/plugin/client/known";
import type { Connectable, ConnectionsKnownProps } from "@loft/plugin/web/Connections";
import { DatabaseIcon } from "lucide-react";

import { useConnectionList } from "../client/connections.ts";
import { describeRow } from "../client/rows.ts";
import type { S3Row } from "../client/rows.ts";
import { PLUGIN } from "../topics.ts";

/** What the line about a row has: its zones where they are not all, and where settings say another level. */
export function useDescribing() {
  const zones = useZones();
  const { whereElse } = useEquipment();
  return (row: S3Row) =>
    describeRow(
      row,
      row._tag === "Bucket"
        ? [whereElse(PLUGIN, row.bucket.id)]
        : [
            ...zonesInRow(row.connection.zones, zones),
            ...(row.connection.hasAll ? [whereElse(PLUGIN, row.connection.id)] : []),
          ],
    );
}

const OFFERED: ReadonlyArray<Connectable> = [{ key: "connection", title: "S3", icon: DatabaseIcon }];

export function ConnectionsKnown({ children }: ConnectionsKnownProps) {
  const { data } = useConnectionList();
  const describe = useDescribing();
  return children({
    connected: data?.map((connection) => ({
      key: connection.id,
      title: connection.name,
      detail: describe({ _tag: "Connection", connection }),
      inZones: connection.zones,
      words: connection.buckets.map(({ name }) => refOf(PLUGIN, name)).join(" "),
    })),
    offered: OFFERED,
  });
}
