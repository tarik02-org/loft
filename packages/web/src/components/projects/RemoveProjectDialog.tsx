import * as Effect from "effect/Effect";
import { useChildrenOf } from "@loft/client/finding/deleting";
import { RESTORABLE_DAYS } from "@loft/domain/Project";
import type * as Project from "@loft/domain/Project";
import { ConfirmDialog } from "@loft/ui/dialogs";
import { OneOf } from "@loft/ui/fields";

import { useDeleteNow } from "#/components/projects/useDelete.ts";

export interface RemoveProjectDialogProps {
  /** One, or several at once, of which none is inside of another. */
  readonly projects: ReadonlyArray<Project.Project>;
  readonly onClose: () => void;
  readonly onDone?: (() => void) | undefined;
}

/** Confirms deleting one or several projects, and asks what becomes of any inside. */
export function RemoveProjectDialog({ projects, onClose, onDone }: RemoveProjectDialogProps) {
  const { title, inside } = useChildrenOf(projects);
  const deleteNow = useDeleteNow();
  return (
    <ConfirmDialog
      title={title}
      description={`You can restore ${projects.length === 1 ? "it" : "them"} from Recently deleted for ${RESTORABLE_DAYS} days.`}
      action="Delete"
      onConfirm={() => Effect.map(deleteNow(projects, inside?.value), () => onDone?.())}
      onClose={onClose}
    >
      {inside !== undefined && (
        <div className="pt-3 text-sm">
          <OneOf {...inside} />
        </div>
      )}
    </ConfirmDialog>
  );
}
