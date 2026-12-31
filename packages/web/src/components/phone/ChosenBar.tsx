import { membersOf } from "@loft/client/projects/threadList";
import type { Branch } from "@loft/client/projects/threadList";
import { useReadThreads } from "@loft/client/queries/threads";
import { cn } from "@loft/ui/utils";
import { AlarmClockIcon, CircleCheckIcon, FolderInputIcon, MailOpenIcon, Trash2Icon } from "lucide-react";
import type { ReactNode } from "react";

import { usePhoneList } from "#/components/phone/listContext.ts";
import { useAsk } from "#/components/projects/ProjectDialogs.tsx";
import { useDelete } from "#/components/projects/useDelete.ts";

interface ActProps {
  readonly label: string;
  readonly isDisabled: boolean;
  readonly isDestructive?: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
}

const Act = ({ label, isDisabled, isDestructive = false, onPress, children }: ActProps) => (
  <button
    type="button"
    disabled={isDisabled}
    className={cn(
      "flex flex-1 cursor-pointer flex-col items-center justify-center gap-1 rounded-(--control-radius) text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset enabled:active:bg-accent disabled:text-faint-foreground [&_svg]:size-5.5",
      isDestructive && "enabled:text-destructive-foreground",
    )}
    onClick={onPress}
  >
    {children}
    {label}
  </button>
);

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
  const ask = useAsk();
  const remove = useDelete();
  const projects = outermost.map(({ project }) => project);
  const isNone = projects.length === 0;
  const unread = chosen.flatMap(membersOf).flatMap((one) => (one.unread ? [one.id] : []));
  return (
    <div className="absolute inset-x-0 bottom-0 z-40 bg-linear-to-t from-background from-40% to-transparent px-4 pt-10 pb-[max(var(--safe-bottom),--spacing(4))]">
      <div
        role="toolbar"
        aria-label="Actions for selected projects"
        className="glass flex h-15 rounded-(--control-radius) border border-edge bg-popover/(--glass-opacity) p-1"
      >
        <Act
          label="Settle"
          isDisabled={isNone}
          onPress={() => {
            settle(outermost, true);
            onDone();
          }}
        >
          <CircleCheckIcon aria-hidden />
        </Act>
        <Act
          label="Snooze"
          isDisabled={isNone}
          onPress={() => {
            snooze(projects);
          }}
        >
          <AlarmClockIcon aria-hidden />
        </Act>
        <Act
          label="Read"
          isDisabled={unread.length === 0}
          onPress={() => {
            read.mutate(unread, { failed: "Couldn't mark all as read" });
            onDone();
          }}
        >
          <MailOpenIcon aria-hidden />
        </Act>
        <Act
          label="Move"
          isDisabled={isNone}
          onPress={() => {
            ask({ kind: "move", projects, onDone });
          }}
        >
          <FolderInputIcon aria-hidden />
        </Act>
        <Act
          label="Delete"
          isDestructive
          isDisabled={isNone}
          onPress={() => {
            remove(projects, onDone);
          }}
        >
          <Trash2Icon aria-hidden />
        </Act>
      </div>
    </div>
  );
}
