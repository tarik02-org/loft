import type { Branch } from "@loft/client/projects/threadList";
import type { MenuAction } from "@loft/ui/ContextMenu";
import { AlarmClockIcon, AlarmClockOffIcon, CircleIcon, EllipsisIcon } from "lucide-react";

import { usePhoneList } from "#/components/phone/listContext.ts";
import type { SwipeAction } from "#/components/phone/SwipeRow.tsx";
import { ICONS, useProjectMenu } from "#/components/projects/menus.ts";
import { useProjectChanges } from "@loft/client/finding/projectChanges";

/** What a finger does to a project: by drawing its row aside, and in the menu that comes as it stays on it. */
export function useDoings(branch: Branch, now: number) {
  const { project, isSettled } = branch;
  const { choose, settle, snooze } = usePhoneList();
  const changes = useProjectChanges({ ...branch, branch });
  const entries = useProjectMenu(branch, { isBelowButtons: true });
  const isSnoozed = project.snoozedUntil !== null && project.snoozedUntil > now;
  const settling = {
    label: changes.settle.label,
    icon: ICONS[changes.settle.sign],
    run: () => {
      settle([branch], !isSettled);
    },
  };
  const snoozing = isSnoozed
    ? { label: "Wake", icon: AlarmClockOffIcon, run: changes.wake }
    : {
        label: "Snooze",
        icon: AlarmClockIcon,
        run: () => {
          snooze([project]);
        },
      };
  return {
    entries,
    quick: (): ReadonlyArray<MenuAction> => [
      { label: settling.label, icon: settling.icon, onSelect: settling.run },
      { label: snoozing.label, icon: snoozing.icon, onSelect: snoozing.run },
      ...(branch.ending?._tag === "Leaving"
        ? [{ label: changes.keepOpen.label, icon: ICONS[changes.keepOpen.sign], onSelect: changes.keepOpen.onSelect }]
        : []),
      { label: changes.pin.label, icon: ICONS[changes.pin.sign], onSelect: changes.pin.onSelect },
      ...(isSettled || isSnoozed || branch.ending?._tag === "Leaving"
        ? []
        : [
            {
              label: "Select",
              icon: CircleIcon,
              onSelect: () => {
                choose(project.id);
              },
            },
          ]),
    ],
    swipe: (more: () => void): { readonly start: SwipeAction; readonly end: ReadonlyArray<SwipeAction> } => ({
      start: { ...settling, tone: "good" },
      end: [
        { label: "More", icon: EllipsisIcon, tone: "plain", run: more },
        { ...snoozing, tone: "later" },
      ],
    }),
  };
}
