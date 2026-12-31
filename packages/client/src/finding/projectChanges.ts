import type { Project } from "@loft/domain/Project";
import { useStart } from "@loft/plugin/client/start";
import { orTell } from "@loft/plugin/client/tell";

import { openIn } from "#/finding/choosing.ts";
import { pausedWords, tellDone } from "#/finding/listDoings.ts";
import { plannedIn } from "#/projects/threadList.ts";
import type { Branch } from "#/projects/threadList.ts";
import { useUpdateProject, useUpdateProjects } from "#/queries/projects.ts";

interface Changed {
  readonly project: Project;
  readonly isSettled: boolean;
  /** Its row, where that is known. */
  readonly branch: Branch | undefined;
}

/** What is done most to one project, for menus, buttons and keys. */
export function useProjectChanges({ project, isSettled, branch }: Changed) {
  const update = useUpdateProject(project.id);
  const updateAll = useUpdateProjects();
  const start = useStart();
  /** What is planned there rests from then on, which nobody would see otherwise. */
  const settleTelling = (settled: Branch, planned: number) => {
    const inside = openIn([settled]).map((one) => one.project.id);
    start(
      updateAll.run({ projectIds: [project.id], change: { settled: true } }).pipe(
        tellDone({
          says: `Settled: ${project.name}${pausedWords(planned)}`,
          undo: updateAll.run({ projectIds: inside, change: { settled: false } }),
          notUndone: "Couldn't reopen the project",
        }),
        orTell("Couldn't settle the project"),
      ),
    );
  };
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
        const planned = isSettled || branch === undefined ? 0 : plannedIn([branch]);
        if (branch !== undefined && planned > 0) {
          settleTelling(branch, planned);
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
