import { useThreads } from "@loft/client/queries/lists";
import type * as Project from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import { useIsHere } from "@loft/ui/here";
import { useEffect, useRef } from "react";

import type { Arrangement } from "#/dock/Arrangement.ts";
import { addThread, closeMoved, closeThreadTab } from "#/dock/opening.ts";

interface Known {
  readonly isClosed: ReadonlyMap<Thread.ThreadId, boolean>;
  /** When the last of them began. */
  readonly newest: number;
}

/**
 * Which threads have a tab is as a person has left it: those without one are in the sidebar. Only what happens to a thread
 * meanwhile brings or takes one. A new one, and one that is open again, gets its tab behind the others, and one that a
 * person settles loses it, unless they look at it.
 */
export function useThreadTabs(
  dock: Arrangement | undefined,
  projectId: Project.ProjectId,
  shown: Thread.ThreadId | undefined,
) {
  const threads = useThreads();
  const isHere = useIsHere();
  const known = useRef<Known>(undefined);
  useEffect(() => {
    if (dock === undefined || !isHere) {
      return;
    }
    const own = threads.filter((thread) => thread.projectId === projectId && thread.parent === null);
    const before = known.current;
    if (before === undefined && dock.api.panels.length === 0) {
      const first = own.find(({ closedAt }) => closedAt === null);
      if (first !== undefined) {
        addThread(dock, first.id);
      }
    }
    for (const { id, closedAt, createdAt } of before === undefined ? [] : own) {
      const isClosed = closedAt !== null;
      const was = before?.isClosed.get(id);
      // Old ones are brought into the list later, and are no news.
      if (was === isClosed || (was === undefined && createdAt <= (before?.newest ?? 0))) {
        continue;
      }
      if (!isClosed) {
        addThread(dock, id);
      } else if (id !== shown) {
        closeThreadTab(dock, id);
      }
    }
    closeMoved(dock, projectId, threads);
    known.current = {
      isClosed: new Map(own.map(({ id, closedAt }) => [id, closedAt !== null])),
      newest: Math.max(before?.newest ?? 0, ...own.map(({ createdAt }) => createdAt)),
    };
  }, [dock, projectId, threads, shown, isHere]);
}
