import { useArrangePins, useMoveProject } from "@loft/client/queries/projects";
import type { Project, ProjectId } from "@loft/domain/Project";
import { showToast } from "@loft/ui/toasts";

import { useAsk } from "#/components/projects/ProjectDialogs.tsx";

interface Going {
  readonly project: Project;
  /** None for the top. */
  readonly to: Project | undefined;
  /** All that are pinned, in their order. It is no longer among them, or it would stay where it is seen. */
  readonly pins: ReadonlyArray<ProjectId>;
}

export function useGrouping() {
  const ask = useAsk();
  const move = useMoveProject();
  const { mutate: arrange } = useArrangePins();

  return ({ project, to, pins }: Going): void => {
    const [projectId, parentId] = [project.id, to?.id ?? null];
    const isPinned = pins.includes(projectId);
    const unpin = () => {
      if (isPinned) {
        arrange(
          pins.filter((id) => id !== projectId),
          { failed: "Couldn't unpin the project" },
        );
      }
    };

    if (parentId === project.parentId) {
      unpin();
      return;
    }

    const undo = () => {
      move.mutate(
        { projectId, parentId: project.parentId },
        {
          failed: "Couldn't move the project back",
          onSuccess: () => {
            if (isPinned) {
              arrange(pins, { failed: "Couldn't pin the project" });
            }
          },
        },
      );
    };

    ask({
      kind: "move",
      projects: [project],
      target: parentId,
      onDone: () => {
        unpin();
        showToast({ says: `Moved “${project.name}”`, action: { name: "Undo", onAct: undo } });
      },
    });
  };
}
