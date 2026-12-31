import { useProjectMeant } from "@loft/client/finding/projectMeant";
import type { ProjectId } from "@loft/domain/Project";
import type { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { OneOf } from "@loft/ui/fields";
import { useZones } from "@loft/client/queries/lists";
import { useState } from "react";

type Keeping = "thread" | "project" | "zone";

const HINTS: Readonly<Record<Keeping, string>> = {
  thread: "It is deleted with this thread.",
  project: "The keychain keeps it for this project and those inside it.",
  zone: "The keychain keeps it.",
};

/**
 * Whether a new secret is only for the conversation, or the keychain keeps it for its project or its zone. `at` is the
 * project that the conversation is in, or is begun in.
 */
export function useKeeping(zoneId: ZoneId, at: ProjectId | null | undefined) {
  const zones = useZones();
  const { meant } = useProjectMeant(at);
  const [chosen, setChosen] = useState<Keeping>("thread");
  // It may be gone while somebody writes.
  const kept = chosen === "project" && meant === undefined ? "thread" : chosen;
  return {
    /** As it is sent. */
    whose: () => ({
      zones: kept === "zone" ? onlyIn(zoneId) : null,
      ...(kept === "project" && meant !== undefined ? { projectId: meant.id } : {}),
    }),
    fields: (
      <OneOf
        label="Available in"
        hint={HINTS[kept]}
        options={[
          { id: "thread", name: "This thread" },
          ...(meant === undefined ? [] : [{ id: "project" as const, name: `Project ${meant.name}` }]),
          {
            id: "zone",
            name: zones.length > 1 ? `Zone ${zones.find(({ id }) => id === zoneId)?.name ?? ""}` : "All projects",
          },
        ]}
        value={kept}
        onChange={setChosen}
      />
    ),
  };
}
