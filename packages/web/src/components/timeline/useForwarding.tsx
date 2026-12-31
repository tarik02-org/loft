import type { Project } from "@loft/domain/Project";
import type { Reference } from "@loft/domain/Reference";
import type { Thread } from "@loft/domain/Thread";
import { DialogPresence } from "@loft/ui/dialogs";
import { useState } from "react";

import { ForwardDialog } from "#/components/kit/laterDialogs.ts";

/** What a person wants to hand on from a thread. */
export function useForwarding(thread: Thread, project: Project) {
  const [places, forward] = useState<ReadonlyArray<Reference>>();
  return {
    forward,
    dialog: (
      <DialogPresence>
        {places === undefined ? undefined : (
          <ForwardDialog
            thread={thread}
            project={project}
            places={places}
            onClose={() => {
              forward(undefined);
            }}
          />
        )}
      </DialogPresence>
    ),
  };
}
