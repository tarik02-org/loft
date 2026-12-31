import type { Project } from "@loft/domain/Project";

import { useListDoings } from "#/finding/listDoings.ts";
import type { Branch } from "#/projects/threadList.ts";
import { useUpdateProject } from "#/queries/projects.ts";

interface Changed {
  readonly project: Project;
  readonly isSettled: boolean;
  /** Its row, where that is known. */
  readonly branch: Branch | undefined;
}

/** What is done most to one project, for menus, buttons and keys. */
export function useProjectChanges({ project, isSettled, branch }: Changed) {
  const update = useUpdateProject(project.id);
  const { settle } = useListDoings();
  const isPinned = project.pin !== null;
  return {
    pin: {
      label: isPinned ? "Unpin" : "Pin",
      sign: isPinned ? "unpin" : "pin",
      onSelect: () => {
        update.mutate(
          { pinned: !isPinned },
          { failed: isPinned ? "Couldn't unpin the project" : "Couldn't pin the project" },
        );
      },
    },
    settle: {
      label: isSettled ? "Reopen" : "Settle",
      sign: isSettled ? "reopen" : "settle",
      onSelect: () => {
        if (branch !== undefined && !isSettled) {
          settle([branch], true);
          return;
        }
        update.mutate(
          { settled: !isSettled },
          { failed: isSettled ? "Couldn't reopen the project" : "Couldn't settle the project" },
        );
      },
    },
    keepOpen: {
      label: "Keep open",
      sign: "reopen",
      onSelect: () => {
        update.mutate({ settled: false }, { failed: "Couldn't keep the project open" });
      },
    },
    keep: {
      label: "Do not settle",
      sign: "keep",
      isChecked: project.settlesOnlyByHand,
      onSelect: () => {
        update.mutate(
          { settlesOnlyByHand: !project.settlesOnlyByHand },
          { failed: "Couldn't change when the project settles" },
        );
      },
    },
    snooze: (until: number) => {
      update.mutate({ snoozedUntil: until }, { failed: "Couldn't snooze the project" });
    },
    wake: () => {
      update.mutate({ snoozedUntil: null }, { failed: "Couldn't wake the project" });
    },
  } as const;
}
