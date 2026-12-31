import { offerOf } from "@loft/client/commands/offers";
import type { CommandId } from "@loft/client/commands/catalog";
import { useProjectChanges } from "@loft/client/finding/projectChanges";
import { endOf, markOfThread } from "@loft/client/projects/threadList";
import { useBranch } from "@loft/client/queries/together";
import type { Project } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import { MenuButton } from "@loft/ui/ContextMenu";
import { Sheet } from "@loft/ui/Sheet";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import { Link } from "@tanstack/react-router";
import {
  AlarmClockIcon,
  CircleCheckIcon,
  EllipsisIcon,
  RotateCcwIcon,
  SearchIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { QUICK } from "#/components/phone/MenuSheet.tsx";
import { toThread } from "#/components/phone/ThreadRow.tsx";
import { ICONS, useThreadMenu } from "#/components/projects/menus.ts";
import { EndingWords } from "#/components/sidebar/EndingWords.tsx";
import { Marker } from "#/components/sidebar/marks.tsx";

interface ThreadSheetProps {
  readonly thread: Thread;
  readonly project: Project;
  readonly open: boolean;
  readonly onClose: () => void;
  /** What there is to know of it. */
  readonly children: ReactNode;
}

/** What the title of a thread opens on a phone: what is done to it most, what there is to know, and the threads beside it. */
export function ThreadSheet({ thread, project, open, onClose, children }: ThreadSheetProps) {
  const now = useNow();
  const menu = useThreadMenu(thread);
  const branch = useBranch(project.id, now);
  /** A subagent settles only with its project. */
  const isOwn = thread.parent === null;
  const end = branch === undefined || !isOwn ? branch : endOf(branch, thread);
  const isSettled = end?.isSettled === true;
  const { keep } = useProjectChanges({ project, isSettled: branch?.isSettled === true, branch });
  /** Once it is gone: what comes then may take the focus. */
  const quick = (label: string, command: CommandId, icon: ReactNode) => (
    <button
      type="button"
      className={QUICK}
      onClick={() => {
        onClose();
        offerOf(command, false)?.run();
      }}
    >
      {icon}
      {label}
    </button>
  );
  return (
    <Sheet
      open={open}
      label="About the thread"
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          onClose();
        }
      }}
    >
      <h2 className="px-4 pb-2 text-lg font-semibold text-balance">{thread.title}</h2>
      {end?.settledBecause !== undefined && (
        <p className="px-4 pb-2 text-sm text-muted-foreground">Settled: {end.settledBecause}</p>
      )}
      {end?.ending !== undefined && (
        <p className="px-4 pb-2 text-sm text-muted-foreground">
          <EndingWords ending={end.ending} />
        </p>
      )}
      <div className="grid grid-cols-4 gap-1.5 px-3 pb-2">
        {quick(
          isSettled ? "Reopen" : "Settle",
          isOwn ? "thread.close" : "thread.settle",
          isSettled ? <RotateCcwIcon aria-hidden /> : <CircleCheckIcon aria-hidden />,
        )}
        {quick("Snooze", "thread.snooze", <AlarmClockIcon aria-hidden />)}
        {quick("Find", "thread.find", <SearchIcon aria-hidden />)}
        <MenuButton
          entries={[
            ...menu(),
            "separator",
            { ...keep, icon: ICONS[keep.sign] },
            {
              label: "View…",
              icon: SlidersHorizontalIcon,
              onSelect: () => {
                onClose();
                offerOf("thread.view", false)?.run();
              },
            },
          ]}
          render={<button type="button" aria-label="More" className={QUICK} />}
        >
          <EllipsisIcon aria-hidden />
          More
        </MenuButton>
      </div>
      <div className="px-2">{children}</div>
      {branch !== undefined && branch.threads.length > 1 && (
        <nav aria-label={project.name} className="px-2 pt-2 select-none">
          <h3 className="px-2 py-1 text-sm font-medium text-faint-foreground">{project.name}</h3>
          {branch.threads.map((one) => {
            const isHere = one.id === thread.id;
            const mark = markOfThread(branch, one, isHere);
            return (
              <Link
                key={one.id}
                {...toThread(one)}
                // One goes from thread to thread here, and back to the list from each.
                replace
                aria-current={isHere ? "page" : undefined}
                className={cn(
                  "flex min-h-11 items-center gap-2.5 rounded-(--control-radius) px-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-accent",
                  isHere && "bg-chosen",
                )}
                onClick={onClose}
              >
                <span className="flex w-4.5 shrink-0 justify-center">
                  <Marker mark={mark} awaited={branch.awaited[one.id] ?? []} />
                </span>
                <span className="min-w-0 truncate">{one.title}</span>
              </Link>
            );
          })}
        </nav>
      )}
    </Sheet>
  );
}
