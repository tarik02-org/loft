import type * as Project from "@loft/domain/Project";
import { layerOfThread, wakeLimitsIn } from "@loft/domain/Settings";
import type { Source } from "@loft/domain/Settings";
import * as Thread from "@loft/domain/Thread";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { wakeTime } from "@loft/utils/wallClock";

import type { Trouble } from "#/message/trouble.ts";
import { raised, useWorthSaying } from "#/notices/heldBack.ts";
import type { Notice } from "#/notices/notice.ts";
import { useUpdateThread, useWakeNow } from "#/queries/threads.ts";
import { useSettingsFor } from "#/queries/together.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
export const EVERYWHERE: Source = { kind: "global", id: null, name: "" };

/** Which limit it was, and where that is said. */
export interface WakeLimit {
  readonly of: "hour" | "minute";
  readonly source: Source;
}

interface HeldBackOptions {
  readonly thread: Thread.Thread;
  readonly project: Project.Project;
  readonly now: number;
  readonly openLimit: (limit: WakeLimit) => void;
}

/** Says that events and other threads wait, as they woke the agent as often as they may. */
export function useHeldBack({ thread, project, now, openLimit }: HeldBackOptions): {
  readonly notice: Notice | undefined;
  readonly troubles: ReadonlyArray<Trouble>;
} {
  const { id, wakesAt, wakesCount = 0, state } = thread;
  const isWaiting = useWorthSaying(state === "running" || wakesCount === 0 ? undefined : wakesAt);
  const usual = useSettingsFor(project);
  const settings = useSettingsFor(project, layerOfThread(thread, now));
  const current = Thread.activeSettings(thread, now);
  const wake = useWakeNow(id);
  const update = useUpdateThread(id);
  const isBusy = wake.isPending || update.isPending;
  // The limit of a minute holds nothing back for longer than that.
  const isOfHour = wakesAt !== undefined && wakesAt - now > 2 * MINUTE;
  const locked = {
    hour: settings.eventWakesPerHour?.source.enforced === true,
    minute: settings.eventWakesPerMinute?.source.enforced === true,
  };
  const more = (isOfHour ? locked.hour : locked.minute) ? undefined : raised(wakeLimitsIn(settings), locked);
  const notice: Notice | undefined =
    !isWaiting || wakesAt === undefined
      ? undefined
      : {
          kind: "heldBack",
          id: "heldBack",
          tone: "info",
          title: `Paused until ${wakeTime(wakesAt, now)}`,
          detail: `${wakesCount} waiting`,
          role: "status",
          acts: [
            {
              label: "Continue now",
              look: "first",
              isOff: isBusy,
              run: () => {
                wake.mutate(undefined, { failed: SHOWN_HERE });
              },
            },
            ...(more === undefined
              ? []
              : [
                  {
                    label:
                      current?.settings.isQuiet === undefined
                        ? "Raise limit for an hour"
                        : `Raise limit until ${wakeTime(current.until, now)}`,
                    look: "other" as const,
                    isOff: isBusy,
                    run: () => {
                      update.mutate({ settings: { settings: more, lasts: HOUR } }, { failed: SHOWN_HERE });
                    },
                  },
                ]),
            {
              label: "Settings",
              look: "settings",
              isOff: false,
              run: () => {
                const said = isOfHour ? usual.eventWakesPerHour : usual.eventWakesPerMinute;
                openLimit({ of: isOfHour ? "hour" : "minute", source: said?.source ?? EVERYWHERE });
              },
            },
          ],
        };
  return {
    notice,
    troubles: [
      { title: "Couldn't wake the agent", ...wake },
      { title: "Couldn't raise the limit", ...update },
    ],
  };
}
