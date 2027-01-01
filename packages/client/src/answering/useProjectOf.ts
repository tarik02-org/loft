import type { Request } from "@loft/domain/Request";

import { useThread } from "#/queries/broughtThreads.ts";
import { useProjectById } from "#/queries/lists.ts";

/** The project of the thread that asks; nothing while that is not known. */
export function useProjectOf({ threadId }: Request) {
  const { thread } = useThread(threadId);
  return useProjectById(thread?.projectId);
}
