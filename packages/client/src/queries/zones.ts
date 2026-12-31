import type * as Zone from "@loft/domain/Zone";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";

/** Creates one that says nothing yet, or gives the one there is another name. */
export const useNameZone = () =>
  useChange(
    ({ id, name }: { readonly id: Zone.ZoneId | undefined; readonly name: string }) =>
      id === undefined ? loft["zones.create"]({ settings: {}, name }) : loft["zones.update"]({ zoneId: id, name }),
    { reads: [KEYS.zones] },
  );

/** Has new projects be in it where nobody says another zone. */
export const useUsualZone = () =>
  useChange((zoneId: Zone.ZoneId) => loft["zones.update"]({ zoneId, isUsual: true }), { reads: [KEYS.zones] });

export const useRemoveZone = () =>
  useChange((zoneId: Zone.ZoneId) => loft["zones.remove"]({ zoneId }), { reads: [KEYS.zones, KEYS.secrets] });
