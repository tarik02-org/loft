import type { TerminalId } from "@loft/domain/Terminal";
import type { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";
import type { ThreadUsage } from "@loft/domain/Usage";
import { createContext, useContext } from "react";

import type { useCompact } from "@loft/client/queries/threads";
import type { RunningCommand } from "@loft/client/thread/running";

/** What the app's own blocks know of the thread that they stand beside, and where they lead. */
export interface ThreadGlance {
  /** None before the first answer. */
  readonly usage: ThreadUsage | undefined;
  /** Whether that is on its way. What says it is in its place then, so that nothing is pushed away by it. */
  readonly isUsageComing: boolean;
  readonly compact: Pick<ReturnType<typeof useCompact>, "mutate" | "isPending" | "data" | "error">;
  readonly commands: ReadonlyArray<RunningCommand>;
  readonly openThread: (id: Thread.ThreadId) => void;
  readonly openContext: () => void;
  readonly openCommand: (callId: CallId) => void;
  readonly openShell: (id: TerminalId) => void;
}

export const GlanceContext = createContext<ThreadGlance | undefined>(undefined);
export function useThreadGlance(): ThreadGlance {
  const glance = useContext(GlanceContext);
  if (glance === undefined) {
    throw new Error("Blocks are shown only beside a thread");
  }
  return glance;
}
