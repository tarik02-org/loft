import { useCommands, useMoreCommands } from "@loft/client/commands/offers";
import type { Zone } from "@loft/domain/Zone";

import { useZoneChoice } from "#/components/zones/useZoneChoice.ts";

/** Shows another zone by a key, or from the list of commands. */
export function ZoneCommands() {
  const { zones, shown, show } = useZoneChoice();
  const all: ReadonlyArray<Zone | undefined> = zones.length === 0 ? [] : [undefined, ...zones];
  const at = all.findIndex((zone) => zone?.id === shown?.id);
  useCommands({
    "zone.next":
      all.length === 0
        ? undefined
        : () => {
            show(all[(at + 1) % all.length]);
          },
  });
  useMoreCommands(() =>
    all
      .filter((zone) => zone?.id !== shown?.id)
      .map((zone) => ({
        command: {
          id: `zone ${zone?.id ?? "all"}`,
          title: zone === undefined ? "Show all zones" : `Go to zone ${zone.name}`,
          group: "Projects",
          keys: [],
        },
        offer: {
          run: () => {
            show(zone);
          },
          when: () => true,
          isInDialog: false,
        },
      })),
  );
  return null;
}
