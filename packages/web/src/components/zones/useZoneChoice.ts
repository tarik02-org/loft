import { useZonesToShow } from "@loft/client/finding/zoneChoice";
import type { Zone } from "@loft/domain/Zone";
import { useRouter } from "@tanstack/react-router";

import { showZone } from "#/components/zones/shownZone.ts";

/** The zones that a window can show, and the way to each. */
export function useZoneChoice() {
  const { history } = useRouter();
  return {
    ...useZonesToShow(),
    show: (zone: Zone | undefined) => {
      showZone(history, zone);
    },
  };
}
