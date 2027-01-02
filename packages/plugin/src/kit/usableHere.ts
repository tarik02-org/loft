import type { ZoneId } from "@loft/domain/Zone";
import { isIn } from "@loft/domain/Zones";
import { useContext } from "react";

import { useCredentialsKit } from "../host/credentialsKit.ts";
import { ZoneHereContext } from "../host/zoneHere.ts";
import type { InZones } from "../web/Connections.ts";

/**
 * Whether something can be used in a zone: without one, in that which its page is shown for. All are listed where that is
 * everywhere.
 */
export function useIsUsableHere(zoneId?: ZoneId) {
  const { credentials } = useCredentialsKit();
  const shown = useContext(ZoneHereContext);
  const zone = zoneId ?? shown;
  return (inZones: InZones): boolean => {
    const zones = typeof inZones === "string" ? credentials.find(({ ref }) => ref === inZones)?.zones : inZones;
    return zone === undefined || (zones !== undefined && isIn(zones, zone));
  };
}
