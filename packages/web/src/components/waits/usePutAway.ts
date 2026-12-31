import { putAwayBy } from "@loft/client/projects/threadList";
import { useOfWork } from "@loft/client/queries/together";
import type { PutAwayBy, ThreadId } from "@loft/domain/Thread";
import { useNow } from "@loft/ui/useNow";

/** Whether what happens outside waits for a thread until it is back, and why. */
export function usePutAway(id: ThreadId): PutAwayBy | undefined {
  const now = useNow();
  return useOfWork((known) => putAwayBy(known, id, now));
}
