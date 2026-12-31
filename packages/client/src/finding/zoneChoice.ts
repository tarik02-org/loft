import type { Zone } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";

import { useShownZone } from "#/finding/shownZone.ts";
import { isShownIn, waitingByZone } from "#/projects/zoneOfPlace.ts";
import { useZones } from "#/queries/lists.ts";
import { useOfWork } from "#/queries/together.ts";

/** The zones that a window can show; none where there is nothing to choose. */
export function useZonesToShow() {
  const all = useZones();
  const shown = useShownZone();
  const waiting = useOfWork(waitingByZone);
  return {
    zones: all.length < 2 ? [] : all,
    shown,
    /** How many threads wait for the person there. */
    waitingIn: ({ id }: Zone) => waiting.find(({ zoneId }) => zoneId === id)?.count ?? 0,
    isAskedElsewhere: waiting.some(({ zoneId }) => !isShownIn(shown, onlyIn(zoneId))),
  };
}
