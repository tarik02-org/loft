import { useContinue, useStop } from "#/queries/threads.ts";
import type * as Thread from "@loft/domain/Thread";
import { SHOWN_HERE } from "@loft/plugin/client/change";

import type { Trouble } from "#/message/trouble.ts";
import type { Offered } from "#/models/modelChoice.ts";

/** Has the agent go on with what it was cut off from. */
interface GoingOn {
  readonly run: () => void;
  readonly isPending: boolean;
  /** Why it cannot. */
  readonly problem: string | undefined;
}

/** What a person can do about what the agent does now. */
export interface ThreadRun {
  /** Only while it works, or one that it started. */
  readonly stop: (() => void) | undefined;
  /** Only where it was cut off. */
  readonly goOn: GoingOn | undefined;
  readonly troubles: ReadonlyArray<Trouble>;
}

interface ThreadRunOptions {
  readonly thread: Thread.Thread;
  readonly isWorking: boolean;
  readonly isCutOff: boolean;
  readonly offered: Offered;
}

export function useThreadRun({ thread, isWorking, isCutOff, offered }: ThreadRunOptions): ThreadRun {
  const stop = useStop(thread.id);
  const goOn = useContinue(thread.id);
  return {
    stop: isWorking
      ? () => {
          stop.mutate(undefined, { failed: SHOWN_HERE });
        }
      : undefined,
    goOn:
      isWorking || !isCutOff
        ? undefined
        : {
            run: () => {
              goOn.mutate(undefined, { failed: SHOWN_HERE });
            },
            isPending: goOn.isPending,
            problem: offered.models.some(
              ({ id, engine }) => id === thread.model && (thread.engine === null || engine === thread.engine),
            )
              ? undefined
              : "Its model or harness is no longer available. Choose another one.",
          },
    troubles: [
      { title: "Couldn't ask the agent to continue", ...goOn },
      { title: "Couldn't stop the agent", ...stop },
    ],
  };
}
