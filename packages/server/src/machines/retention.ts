import * as Duration from "effect/Duration";
import type { Abilities, Machine } from "@loft/domain/Machine";
import type { MachineSettings } from "@loft/domain/Retention";

import type { MachineRecord } from "../environments/MachineStore.ts";

const MINUTE = Duration.toMillis("1 minute");
const DAY = Duration.toMillis("1 day");

/** Where one goes that nobody needs. */
export const restOf = (can: Abilities) => (can.suspend || can.keepsDisk ? "cold" : "archived");

/** What becomes of a machine by itself, and when. Nothing does of one that is on its way to something else. */
export function nextOf(
  record: Pick<MachineRecord, "state" | "wanted" | "leaving" | "kept" | "since" | "lastActiveAt" | "heldUntil">,
  settings: Required<MachineSettings>,
  can: Abilities,
): Machine["next"] {
  const after = (state: "cold" | "archived" | "deleted", from: number, time: number) =>
    time === 0 ? null : { state, at: Math.max(from + time, record.heldUntil ?? 0) };
  if (record.leaving !== null) {
    return null;
  }
  switch (record.state) {
    case "hot":
      return record.wanted === "hot"
        ? after(restOf(can), record.lastActiveAt, settings.coolAfterMinutes * MINUTE)
        : null;
    case "cold":
      return record.wanted === "cold" ? after("archived", record.since, settings.archiveAfterDays * DAY) : null;
    case "archived":
    case "lost":
      return record.kept || record.wanted === "hot" || record.wanted === "deleted"
        ? null
        : after("deleted", record.since, settings.deleteAfterDays * DAY);
    case "requested":
    case "deleted":
      return null;
  }
}
