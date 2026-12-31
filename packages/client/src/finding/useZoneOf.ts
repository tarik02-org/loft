import type { Request } from "@loft/domain/Request";
import type { ZoneId } from "@loft/domain/Zone";

import { useProjectOf } from "#/answering/useProjectOf.ts";
import { useZoneForNew } from "#/finding/shownZone.ts";

/** The zone of the thread that asks. Of one that has just been deleted nobody knows it any more. */
export function useZoneOf(request: Request): ZoneId {
  const forNew = useZoneForNew();
  return useProjectOf(request)?.zoneId ?? forNew;
}
