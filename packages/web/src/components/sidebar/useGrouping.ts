import { changesNothing } from "@loft/client/finding/moving";
import { previewOfMove, useArrangePins, useMoveProject } from "@loft/client/queries/projects";
import type { Project, ProjectId } from "@loft/domain/Project";
import { useStart } from "@loft/plugin/client/start";
import { orTell } from "@loft/plugin/client/tell";
import { showToast } from "@loft/ui/toasts";
import * as Effect from "effect/Effect";

import { useAsk } from "#/components/projects/ProjectDialogs.tsx";

interface Going {
  readonly project: Project;
  /** What it is inside of now, if anything. */
  readonly from: Project | undefined;
  /** None for the top. */
  readonly to: Project | undefined;
  /** All that are pinned, in their order. It is no longer among them, or it would stay where it is seen. */
  readonly pins: ReadonlyArray<ProjectId>;
}

/** Puts a project into another one, or takes it out: at once where that changes nothing for it, and else in the dialog. */
export function useGrouping() {
  const ask = useAsk();
  const start = useStart();
  const move = useMoveProject();
  const { mutate: arrange } = useArrangePins();
  return ({ project, from, to, pins }: Going): void => {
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
    start(
      previewOfMove(projectId, parentId).pipe(
        Effect.flatMap((preview) => {
          if (preview.problem !== null || !changesNothing(preview)) {
            return Effect.sync(() => {
              ask({ kind: "move", projects: [project], target: parentId, onDone: unpin });
            });
          }
          return Effect.map(move.run({ projectId, parentId }), () => {
            unpin();
            showToast({
              says:
                to === undefined
                  ? `Moved “${project.name}” out of “${from?.name}”`
                  : `Moved “${project.name}” into “${to.name}”`,
              action: { name: "Undo", onAct: undo },
            });
          });
        }),
        orTell("Couldn't move the project"),
      ),
    );
  };
}
