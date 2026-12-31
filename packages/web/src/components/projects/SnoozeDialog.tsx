import * as Effect from "effect/Effect";
import type * as Project from "@loft/domain/Project";

import { useUpdateProjects } from "@loft/client/queries/projects";
import { FormDialog } from "@loft/ui/dialogs";
import { Field, text } from "@loft/ui/fields";
import { fieldTime } from "@loft/utils/wallClock";
import { tomorrow } from "@loft/client/waking/snooze";
import { useNow } from "@loft/ui/useNow";

export interface SnoozeDialogProps {
  /** One, or several at once. */
  readonly projects: ReadonlyArray<Project.Project>;
  readonly onClose: () => void;
  readonly onSnoozed?: (() => void) | undefined;
}

export function SnoozeDialog({ projects, onClose, onSnoozed }: SnoozeDialogProps) {
  const update = useUpdateProjects();
  const now = useNow();
  return (
    <FormDialog
      title="Snooze until"
      description="The project is hidden until then. Agents keep working, and a failure, a question or a message brings it back sooner."
      onClose={onClose}
      onSubmit={(form) => {
        const until = new Date(text(form, "until")).getTime();
        if (until <= Date.now()) {
          throw new Error("Choose a time in the future");
        }
        const snoozed = update.run({ projectIds: projects.map(({ id }) => id), change: { snoozedUntil: until } });
        return Effect.map(snoozed, () => onSnoozed?.());
      }}
    >
      <Field label="Time" name="until" type="datetime-local" required defaultValue={fieldTime(tomorrow(now))} />
    </FormDialog>
  );
}
