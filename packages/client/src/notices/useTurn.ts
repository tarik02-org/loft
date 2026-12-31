import { showHidden } from "@loft/domain/hiddenText";
import type * as Project from "@loft/domain/Project";
import { startedAtOnceIn } from "@loft/domain/Settings";
import type { Source } from "@loft/domain/Settings";
import type * as Thread from "@loft/domain/Thread";
import { SHOWN_HERE } from "@loft/plugin/client/change";

import { NOT_STARTED, NOT_STOPPED, TURN } from "#/projects/turnWords.ts";
import type { Trouble } from "#/message/trouble.ts";
import type { Notice } from "#/notices/notice.ts";
import { EVERYWHERE } from "#/notices/useHeldBack.ts";
import { useOfThreads, useProjects } from "#/queries/lists.ts";
import { useContinue, useStop } from "#/queries/threads.ts";
import { useSettingsFor } from "#/queries/together.ts";

interface TurnOptions {
  readonly thread: Thread.Thread;
  readonly project: Project.Project;
  /** Leads to where it is said how many may be at work at once. */
  readonly openStartedAtOnce: (source: Source) => void;
}

/** Says that a thread has not begun, as the agent that started it has as many at work as it may, and which one that is. */
export function useTurn({ thread: { id, queuedAt, startedBy }, project, openStartedAtOnce }: TurnOptions): {
  readonly notice: Notice | undefined;
  readonly troubles: ReadonlyArray<Trouble>;
} {
  const start = useContinue(id);
  const stop = useStop(id);
  const asker = useOfThreads((threads) => threads.find((one) => one.id === startedBy?.threadId));
  const from = useProjects().find((one) => one.id === asker?.projectId);
  const settings = useSettingsFor(from ?? project);
  const isOff = start.isPending || stop.isPending;
  const notice: Notice | undefined =
    queuedAt === undefined
      ? undefined
      : {
          kind: "turn",
          id: "turn",
          tone: "info",
          title: "Waiting for its turn",
          detail: `${asker === undefined ? "The agent that started it" : `“${showHidden(asker.title)}”`} runs ${startedAtOnceIn(settings)} at a time.`,
          role: "status",
          acts: [
            {
              label: TURN.start,
              look: "first",
              isOff,
              run: () => {
                start.mutate(undefined, { failed: SHOWN_HERE });
              },
            },
            {
              label: TURN.drop,
              look: "other",
              isOff,
              run: () => {
                stop.mutate(undefined, { failed: SHOWN_HERE });
              },
            },
            {
              label: "Settings",
              look: "settings",
              isOff: false,
              run: () => {
                openStartedAtOnce(settings.startedAtOnce?.source ?? EVERYWHERE);
              },
            },
          ],
        };
  return {
    notice,
    troubles: [
      { title: NOT_STARTED, ...start },
      { title: NOT_STOPPED, ...stop },
    ],
  };
}
