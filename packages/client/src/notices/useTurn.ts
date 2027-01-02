import { showHidden } from "@loft/domain/hiddenText";
import type * as Project from "@loft/domain/Project";
import { startedAtOnceIn } from "@loft/domain/Settings";
import type { Source } from "@loft/domain/Settings";
import { partsOf } from "@loft/domain/Model";
import type * as Thread from "@loft/domain/Thread";
import type { TurnLine } from "@loft/domain/TurnSlot";
import { SHOWN_HERE } from "@loft/plugin/client/change";

import { NOT_STARTED, NOT_STOPPED, TURN } from "#/projects/turnWords.ts";
import type { Trouble } from "#/message/trouble.ts";
import type { Notice } from "#/notices/notice.ts";
import { EVERYWHERE } from "#/notices/useHeldBack.ts";
import { useThreadAtHand, useProjectById } from "#/queries/lists.ts";
import { useContinue, useStartNow, useStop, useTurnLine } from "#/queries/threads.ts";
import { useSettingsFor } from "#/queries/together.ts";

interface TurnOptions {
  readonly thread: Thread.Thread;
  readonly project: Project.Project;
  /** Leads to where it is said how many may be at work at once. */
  readonly openStartedAtOnce: (source: Source) => void;
  /** Leads to where it is said how many may be at work at once with a provider. */
  readonly openProvider: (provider: string) => void;
}

const MOST_NAMED = 3;
/** Why it waits, and behind what. */
const lineInWords = ({ by, most, atWork, ahead }: TurnLine, model: Thread.Thread["model"]): string => {
  const titles = atWork.slice(0, MOST_NAMED).map(({ title }) => `“${showHidden(title)}”`);
  const more = atWork.length - titles.length;
  const who = by === "subagents" ? "Its agent" : by === "model" ? model : partsOf(model).provider;
  return [
    `${who} runs ${most} ${by === "subagents" ? "subagents " : ""}at a time.`,
    `At work: ${[...titles, ...(more === 0 ? [] : [`${more} more`])].join(", ")}.`,
    ...(ahead === 0 ? [] : [`${ahead} ahead of it.`]),
  ].join(" ");
};

/** Says that a thread waits for its turn: to begin, as the agent that started it has as many at work, or at its provider. */
export function useTurn({
  thread: { id, model, queuedAt, startedBy, state, slot },
  project,
  openStartedAtOnce,
  openProvider,
}: TurnOptions): {
  readonly notice: Notice | undefined;
  readonly troubles: ReadonlyArray<Trouble>;
} {
  const start = useContinue(id);
  const stop = useStop(id);
  const isInLine = state === "running" && slot?.state === "waits";
  const line = useTurnLine(id, isInLine);
  const startNow = useStartNow(id);
  const asker = useThreadAtHand(startedBy?.threadId);
  const from = useProjectById(asker?.projectId);
  const settings = useSettingsFor(from ?? project);
  const isOff = start.isPending || stop.isPending || startNow.isPending;
  const inLine: Notice | undefined = !isInLine
    ? undefined
    : {
        kind: "turn",
        id: "turn",
        tone: "info",
        title: TURN.title,
        detail: line === undefined ? undefined : lineInWords(line, model),
        role: "status",
        acts: [
          {
            label: TURN.start,
            look: "first",
            isOff,
            run: () => {
              startNow.mutate(undefined, { failed: SHOWN_HERE });
            },
          },
          {
            label: "Stop thread",
            look: "other",
            isOff,
            run: () => {
              stop.mutate(undefined, { failed: SHOWN_HERE });
            },
          },
          ...(line === undefined || line.by === "subagents"
            ? []
            : [
                {
                  label: "Settings",
                  look: "settings",
                  isOff: false,
                  run: () => {
                    openProvider(partsOf(model).provider);
                  },
                } as const,
              ]),
        ],
      };
  const notice: Notice | undefined =
    queuedAt === undefined
      ? inLine
      : {
          kind: "turn",
          id: "turn",
          tone: "info",
          title: TURN.title,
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
      { title: NOT_STARTED, ...startNow },
      { title: NOT_STOPPED, ...stop },
    ],
  };
}
