import { membersOf } from "@loft/client/projects/threadList";
import type { Branch } from "@loft/client/projects/threadList";
import { useReadThreads } from "@loft/client/queries/threads";
import { cn } from "@loft/ui/utils";
import { AlarmClockIcon, CircleCheckIcon, FolderInputIcon, MailOpenIcon, Trash2Icon } from "lucide-react";

import { usePhoneList } from "#/components/phone/listContext.ts";
import { useSelectedProjects } from "#/components/projects/useSelectedProjects.ts";

interface ChosenBarProps {
  readonly chosen: ReadonlyArray<Branch>;
  /** Those of them that are inside of no other. */
  readonly outermost: ReadonlyArray<Branch>;
  readonly onDone: () => void;
}

/** In the place of the bar while several are chosen: what can be done to all of them. */
export function ChosenBar({ chosen, outermost, onDone }: ChosenBarProps) {
  const { settle, snooze } = usePhoneList();
  const read = useReadThreads();
  const selected = useSelectedProjects(outermost, settle, onDone);
  const isNone = outermost.length === 0;
  const unread = chosen.flatMap(membersOf).flatMap((one) => (one.unread ? [one.id] : []));

  const actions = [
    { label: "Settle", icon: CircleCheckIcon, isDisabled: isNone, onPress: () => selected.settle(outermost, true) },
    { label: "Snooze", icon: AlarmClockIcon, isDisabled: isNone, onPress: () => snooze(selected.projects) },
    {
      label: "Read",
      icon: MailOpenIcon,
      isDisabled: unread.length === 0,
      onPress: () => {
        read.mutate(unread, { failed: "Couldn't mark all as read" });
        onDone();
      },
    },
    { label: "Move", icon: FolderInputIcon, isDisabled: isNone, onPress: selected.move },
    { label: "Delete", icon: Trash2Icon, isDisabled: isNone, isDestructive: true, onPress: selected.remove },
  ];

  return (
    <div className="absolute inset-x-0 bottom-0 z-40 bg-linear-to-t from-background from-40% to-transparent px-4 pt-10 pb-[max(var(--safe-bottom),--spacing(4))]">
      <div
        role="toolbar"
        aria-label="Actions for selected projects"
        className="glass flex h-15 rounded-(--control-radius) border border-edge bg-popover/(--glass-opacity) p-1"
      >
        {actions.map(({ label, icon: Icon, isDisabled, isDestructive, onPress }) => (
          <button
            key={label}
            type="button"
            disabled={isDisabled}
            className={cn(
              "flex flex-1 cursor-pointer flex-col items-center justify-center gap-1 rounded-(--control-radius) text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset enabled:active:bg-accent disabled:text-faint-foreground [&_svg]:size-5.5",
              isDestructive && "enabled:text-destructive-foreground",
            )}
            onClick={onPress}
          >
            <Icon aria-hidden />
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
