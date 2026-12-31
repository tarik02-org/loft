import { orTell } from "@loft/plugin/client/tell";
import { useStart } from "@loft/plugin/client/start";
import * as Effect from "effect/Effect";
import { tellDone, useSnoozing } from "@loft/client/finding/listDoings";
import { snoozeOptions } from "@loft/client/waking/snooze";
import type { Project } from "@loft/domain/Project";
import { useNow } from "@loft/ui/useNow";
import { wakeTime } from "@loft/utils/wallClock";
import { AlarmClockIcon, CalendarClockIcon } from "lucide-react";

import { MenuSheet } from "#/components/phone/MenuSheet.tsx";
import { useAsk } from "#/components/projects/ProjectDialogs.tsx";

interface SnoozeSheetProps {
  /** Those it is about; it stays while it goes out of sight. */
  readonly projects: ReadonlyArray<Project>;
  readonly open: boolean;
  readonly onClose: () => void;
  /** Once a time is chosen. */
  readonly onDone: () => void;
}

/** Until when one or several are to be out of the way. */
export function SnoozeSheet({ projects, open, onClose, onDone }: SnoozeSheetProps) {
  const now = useNow();
  const ask = useAsk();
  const start = useStart();
  const { change, done, notDone } = useSnoozing(projects);
  return (
    <MenuSheet
      open={open}
      title="Snooze"
      onClose={onClose}
      entries={[
        ...snoozeOptions(now).map(({ label, until }) => ({
          label,
          icon: AlarmClockIcon,
          detail: wakeTime(until, now),
          onSelect: () => {
            start(change(until).pipe(tellDone(done), orTell(notDone)));
            onDone();
          },
        })),
        "separator",
        {
          label: "Pick a time…",
          icon: CalendarClockIcon,
          onSelect: () => {
            ask({
              kind: "snooze",
              projects,
              onSnoozed: () => {
                start(Effect.void.pipe(tellDone(done)));
              },
            });
            onDone();
          },
        },
      ]}
    />
  );
}
