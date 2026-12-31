import { useAwayKind } from "@loft/client/connection/connection";
import { useDeletedWith, useRestoreProjects } from "@loft/client/queries/projects";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { useIsAway } from "@loft/plugin/client/known";

import { Missing } from "#/components/frame/PageTrouble.tsx";

interface MissingPlaceProps {
  readonly threadId?: ThreadId | undefined;
  readonly projectId?: ProjectId | undefined;
}

/** For a link to a project or a thread that is not there. One that was deleted can be restored from here. */
export function MissingPlace({ threadId, projectId }: MissingPlaceProps) {
  const deleted = useDeletedWith(threadId ?? projectId);
  const restore = useRestoreProjects();
  const isAway = useIsAway();
  const awayKind = useAwayKind();
  return deleted === undefined ? (
    threadId !== undefined && isAway ? (
      <Missing kind={awayKind} says="This thread can't be shown while offline" />
    ) : (
      <Missing says={threadId === undefined ? "This project doesn't exist" : "This thread doesn't exist"} />
    )
  ) : (
    <Missing
      says={`The project “${deleted.name}” was deleted`}
      actions={[
        {
          name: "Restore",
          onAct: () => {
            restore.mutate([deleted.id], { failed: "Couldn't restore the project" });
          },
        },
      ]}
    />
  );
}
