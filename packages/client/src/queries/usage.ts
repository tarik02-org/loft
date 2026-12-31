import type * as Thread from "@loft/domain/Thread";
import { ask } from "@loft/plugin/host/ask";
import { useQuery } from "@tanstack/react-query";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { keptFor } from "#/queries/keptFor.ts";

/** How full a thread's context is and what it cost. It is read again when `by` is another: what it follows from, once that is known. */
export const useThreadUsage = (threadId: Thread.ThreadId, by: ReadonlyArray<string | number> | undefined) =>
  useQuery({
    queryKey: [...KEYS.threadUsage, threadId, by],
    queryFn: () => ask(loft["usage.thread"]({ threadId })),
    enabled: by !== undefined,
    placeholderData: keptFor(threadId),
    gcTime: 0,
  }).data;
