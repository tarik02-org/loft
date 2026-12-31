import type { Thread } from "@loft/domain/Thread";

import { useListDoings } from "#/finding/listDoings.ts";
import { endOf, isAlone } from "#/projects/threadList.ts";
import type { Branch } from "#/projects/threadList.ts";
import { useUpdateProjects } from "#/queries/projects.ts";
import { useSettleThread } from "#/queries/threads.ts";

/** Has a thread settle, or stay open, for menus, buttons and commands. `branch` is its project, which stands for its only thread. */
export function useThreadChanges() {
  const { settle } = useListDoings();
  const updateProjects = useUpdateProjects();
  const updateThread = useSettleThread();
  return (thread: Thread, branch: Branch) => {
    const end = endOf(branch, thread);
    const isSettled = end?.isSettled === true;
    const open = (failed: string) => {
      if (isAlone(branch) && thread.closedAt === null) {
        updateProjects.mutate({ projectIds: [thread.projectId], change: { settled: false } }, { failed });
      } else {
        updateThread.mutate({ threadId: thread.id, settled: false }, { failed });
      }
    };
    return {
      settle: {
        label: isSettled ? "Reopen" : "Settle",
        sign: isSettled ? "reopen" : "settle",
        onSelect: () => {
          if (isSettled) {
            open("Couldn't reopen the thread");
          } else if (isAlone(branch)) {
            settle([branch], true);
          } else {
            settle([], true, [thread]);
          }
        },
      },
      /** Only while it is about to settle by itself. */
      keepOpen:
        end?.ending?._tag === "Leaving"
          ? ({
              label: "Keep open",
              sign: "reopen",
              onSelect: () => {
                open("Couldn't keep the thread open");
              },
            } as const)
          : undefined,
    } as const;
  };
}
