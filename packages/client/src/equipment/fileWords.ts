import type { Attachment, AttachmentNow } from "@loft/domain/Attachment";
import type { Machine } from "@loft/domain/Machine";
import * as FileSize from "@loft/utils/FileSize";

import { machineState } from "#/equipment/machines.ts";

/** What to say below the name of a file that can be opened, or why it cannot. */
export function fileWords(file: Attachment, now: AttachmentNow | undefined, machine: Machine | undefined): string {
  const { state = "Here", size = file.size, link = null } = now ?? {};
  switch (state) {
    case "Here":
      return link === null ? FileSize.say(size) : `${FileSize.say(size)} · ${link.environment}`;
    case "Changed":
      return `Changed · ${link?.environment ?? ""}`;
    case "Asleep":
      return `${machine === undefined ? "Asleep" : machineState(machine).word} · ${link?.environment ?? ""}`;
    case "Away":
      return `Unavailable · ${link?.environment ?? ""}`;
    case "Gone":
      return "Deleted";
  }
}
