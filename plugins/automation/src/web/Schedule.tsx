import type { Project } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import { makeCommand, useCommand } from "@loft/plugin/client/Command";
import { DialogPresence } from "@loft/ui/dialogs";
import { useState } from "react";

import { AutomationDialog } from "./dialog.ts";

export const SCHEDULE = makeCommand({
  plugin: "automation",
  name: "schedule",
  title: "Automate something…",
  group: "This thread",
  keys: [],
  slash: { word: "schedule", takes: "what, and when", isChoice: true },
});

interface ScheduleProps {
  readonly thread: Thread;
  readonly project: Project;
}

/** Has the agent make one of what is written behind the command, as only it understands when that is; or opens the form. */
export function Schedule({ thread, project }: ScheduleProps) {
  const [isAsking, setIsAsking] = useState(false);
  useCommand(
    SCHEDULE,
    // Nothing can wake a subagent.
    thread.parent !== null
      ? undefined
      : (called) => {
          const words = called?.text.trim() ?? "";
          if (called === undefined || words === "") {
            setIsAsking(true);
          } else {
            called.send(`Schedule this: ${words}`);
          }
        },
  );
  return (
    <DialogPresence>
      {isAsking ? (
        <AutomationDialog
          projectId={project.id}
          threadId={thread.id}
          onClose={() => {
            setIsAsking(false);
          }}
        />
      ) : undefined}
    </DialogPresence>
  );
}
