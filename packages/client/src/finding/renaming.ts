import { useStart } from "@loft/plugin/client/start";
import { orTell } from "@loft/plugin/client/tell";
import type { ThreadId } from "@loft/domain/Thread";
import { createStore } from "zustand";

import { nameFrom } from "#/projects/branchFacts.ts";
import { aloneIn } from "#/projects/listed.ts";
import type { Branch } from "#/projects/threadList.ts";
import { useUpdateProjects } from "#/queries/projects.ts";
import { useRenameThread } from "#/queries/threads.ts";
import type { ProjectId } from "@loft/domain/Project";

/** Names what a row is of: its thread where that is all there is, by which its project is called too. */
export function useRenameRow() {
  const start = useStart();
  const updateThread = useRenameThread();
  const updateProjects = useUpdateProjects();
  return (branch: Branch, typed: string) => {
    const wanted = nameFrom(typed);
    const alone = aloneIn(branch);
    if (branch.project.isNamed || alone === undefined) {
      start(
        updateProjects
          .run({ projectIds: [branch.project.id], change: { name: wanted } })
          .pipe(orTell("Couldn't rename the project")),
      );
    } else if (wanted !== null && wanted !== alone.title) {
      start(updateThread.run({ threadId: alone.id, title: wanted }).pipe(orTell("Couldn't rename the thread")));
    }
  };
}

interface Asked {
  readonly id: ProjectId | undefined;
  /** The thread with which it came to be: once the person is elsewhere, nothing is asked any more. */
  readonly at: ThreadId | undefined;
}
export const NOT_ASKED: Asked = { id: undefined, at: undefined };
/** The project that has just come to be, as a person began a second thread beside another: its row asks for a name. */
export const namingNow = createStore<Asked>(() => NOT_ASKED);
