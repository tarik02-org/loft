import type * as Project from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { wakeTime } from "@loft/utils/wallClock";

import type { Trouble } from "#/message/trouble.ts";
import { isWorthSnoozing, resetWords } from "#/models/limits.ts";
import type { Act, Notice } from "#/notices/notice.ts";
import { useUpdateProject } from "#/queries/projects.ts";
import { useResumeAtReset } from "#/queries/threads.ts";
import type { ThreadRun } from "#/thread/useThreadRun.ts";

interface LimitOptions {
  readonly thread: Thread.Thread;
  readonly project: Project.Project;
  readonly goOn: ThreadRun["goOn"];
  readonly now: number;
  readonly isResuming: boolean;
}

/** Makes of what is said of a failed run until when the provider's limit lasts, and what to do about it. */
export function useLimit({ thread, project, goOn, now, isResuming }: LimitOptions) {
  const update = useUpdateProject(project.id);
  const resume = useResumeAtReset(thread.id);
  const isSnoozed = project.snoozedUntil !== null && project.snoozedUntil > now;
  const { resumesAt } = thread;
  // A subagent answers to a thread that may well go on.
  const isOwn = thread.parent === null;
  const actsFor = ({ resetsAt }: Thread.Limit): ReadonlyArray<Act> => [
    ...(goOn === undefined && !isResuming
      ? []
      : [
          {
            label: "Resume now",
            look: "first" as const,
            isOff: goOn === undefined || goOn.isPending || goOn.problem !== undefined,
            problem: goOn?.problem,
            run: () => {
              goOn?.run();
              // It would work where nobody sees it.
              if (isSnoozed) {
                update.mutate({ snoozedUntil: null }, { failed: SHOWN_HERE });
              }
            },
          },
        ]),
    ...(isOwn && (resumesAt !== undefined || resetsAt > now)
      ? [
          {
            label: resumesAt === undefined ? "Resume at reset" : "Cancel",
            name: resumesAt === undefined ? undefined : "Cancel resuming",
            look: "other" as const,
            isOff: isResuming || resume.isPending,
            run: () => {
              resume.mutate(resumesAt === undefined, { failed: SHOWN_HERE });
            },
          },
        ]
      : []),
    ...(isOwn && (isSnoozed || isWorthSnoozing(resetsAt, now))
      ? [
          {
            label: isSnoozed ? "Wake now" : "Snooze until reset",
            look: "least" as const,
            isOff: isResuming || update.isPending,
            run: () => {
              update.mutate({ snoozedUntil: isSnoozed ? null : resetsAt }, { failed: SHOWN_HERE });
            },
          },
        ]
      : []),
  ];
  const troubles: ReadonlyArray<Trouble> = [
    { title: "Couldn't snooze the project", ...update },
    { title: "Couldn't change when it resumes", ...resume },
  ];
  return {
    notice: (failed: Notice, limit: Thread.Limit): Notice => ({
      ...failed,
      kind: "limit",
      tone: "warning",
      title: "Usage limit reached",
      detail: resumesAt === undefined ? resetWords(limit.resetsAt, now) : `Resumes ${wakeTime(resumesAt, now)}`,
      acts: actsFor(limit),
    }),
    troubles,
  };
}
