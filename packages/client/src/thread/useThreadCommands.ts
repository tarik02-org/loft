import type * as Thread from "@loft/domain/Thread";

import { useCommands } from "#/commands/offers.ts";
import type { ThreadRun } from "#/thread/useThreadRun.ts";
import type { Telling } from "#/message/telling.ts";
import type { useCompact } from "#/queries/threads.ts";
import type { useThreadUsage } from "#/queries/usage.ts";

interface ThreadCommandsOptions extends Pick<ThreadRun, "stop" | "goOn"> {
  readonly usage: ReturnType<typeof useThreadUsage>;
  readonly compact: ReturnType<typeof useCompact>;
  /** The thread that it works for or was forked from, while that is there. */
  readonly cameFrom: Thread.Thread | undefined;
  readonly opening: { readonly openContext: () => void; readonly openThread: (id: Thread.ThreadId) => void };
  /** Shows or hides the settings of the view. */
  readonly toggleView: () => void;
  readonly tell: Telling;
  readonly isInSight: () => boolean;
}

/** What keys and the palette can do in the thread that is in sight. */
export function useThreadCommands({
  stop,
  goOn,
  usage,
  compact,
  cameFrom,
  opening,
  toggleView,
  tell,
  isInSight,
}: ThreadCommandsOptions): void {
  useCommands(
    {
      "agent.stop": stop,
      "agent.goOn": goOn === undefined || goOn.isPending || goOn.problem !== undefined ? undefined : goOn.run,
      "thread.compact":
        usage?.canCompact === true && !compact.isPending
          ? (called) => {
              compact.mutate(called?.text === "" ? undefined : called?.text, {
                failed: "Couldn't compact the thread",
                onSuccess: (isEnough) => {
                  if (!isEnough) {
                    tell.problem("There isn't enough to compact yet");
                    called?.giveBack();
                  }
                },
                onError: () => {
                  called?.giveBack();
                },
              });
            }
          : undefined,
      "thread.view": toggleView,
      "thread.context": usage === undefined ? undefined : opening.openContext,
      "thread.origin":
        cameFrom === undefined
          ? undefined
          : () => {
              opening.openThread(cameFrom.id);
            },
    },
    { when: isInSight },
  );
}
