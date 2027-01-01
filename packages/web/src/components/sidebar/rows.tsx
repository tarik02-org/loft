import { useProjectChanges } from "@loft/client/finding/projectChanges";
import { namingNow, NOT_ASKED, useRenameRow } from "@loft/client/finding/renaming";
import { nameOf } from "@loft/client/projects/listed";
import { isPressing } from "@loft/client/projects/standing";
import { everyBranch, isAt } from "@loft/client/projects/threadList";
import type { ProjectId } from "@loft/domain/Project";
import { ContextMenu } from "@loft/ui/ContextMenu";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { slides } from "@loft/ui/Slides";
import { Tip } from "@loft/ui/Tip";
import { Button } from "@loft/ui/button";
import { carded } from "@loft/ui/carded";
import { useUnsaved } from "@loft/ui/unsaved";
import { cn } from "@loft/ui/utils";
import { Link, useParams } from "@tanstack/react-router";
import { AlarmClockOffIcon } from "lucide-react";
import { useState } from "react";
import { useStore } from "zustand";

import { ICONS, useProjectMenu } from "#/components/projects/menus.ts";
import type { BranchRowProps, FoldRowProps } from "#/components/sidebar/BranchRows.tsx";
import { DraggableEntry, UnderEntry } from "#/components/sidebar/SidebarDrag.tsx";
import { Sign } from "#/components/sidebar/marks.tsx";
import { indented, ROW } from "#/components/sidebar/rowLook.ts";

/** A row that has nothing but what is under it. */
export const FoldButton = ({ name, isOpen, holds, count, level = 1, title, onToggle }: FoldRowProps) => (
  <button
    type="button"
    {...slides(name)}
    aria-expanded={isOpen}
    className={cn(ROW, "min-h-7 w-full min-w-0 cursor-pointer gap-1.5 text-xs font-medium")}
    style={indented(level)}
    onClick={onToggle}
  >
    <FoldChevron isOpen={isOpen} className="size-3 shrink-0" />
    <span className="truncate">{level > 1 ? `${count} settled` : title}</span>
    {!isOpen && holds !== undefined && <Sign stand={holds} />}
    {level === 1 && <span className="ms-auto font-normal tabular-nums text-faint-foreground">{count}</span>}
  </button>
);

interface Renaming {
  readonly label: string;
  /** Whether nobody has asked for it, so that it takes the focus from nothing. */
  readonly isOffered: boolean;
  readonly onDone: (typed: string | undefined) => void;
}

export function DesktopRow({
  branch,
  at,
  row,
  level,
  isSnoozed,
  alone,
  own,
  canFold,
  isOpen,
  toggle,
  children,
}: BranchRowProps) {
  const { id } = branch.project;
  const { name, title, fold, to, isLeaving } = row;
  const renameRow = useRenameRow();
  const { rename, renaming } = useRenaming(id, (typed) => {
    renameRow(branch, typed);
  });
  const entries = useProjectMenu(branch, { onRename: rename });
  const isFolded = canFold && !isOpen;
  const isCurrent = isAt(branch, at) || (isFolded && everyBranch(branch.children).some((one) => isAt(one, at)));
  const card: Parameters<typeof carded> = alone === undefined ? ["project", id] : ["thread", alone.id];

  return (
    <div>
      <DraggableEntry id={id} isStill={renaming !== undefined} onHeld={isFolded ? toggle : undefined}>
        <ContextMenu
          entries={entries}
          render={
            <div
              {...slides(name)}
              {...(renaming === undefined ? carded(...card) : {})}
              className="group/row relative"
            />
          }
        >
          {/* In the row, whose menu would take the focus from it if it went away with the rest. */}
          {renaming !== undefined ? (
            <NameField title={title} level={level} renaming={renaming} />
          ) : (
            <Tip says={title} whenCut side="right">
              <Link
                {...to}
                // The row is dragged as we do it, not as a link.
                draggable={false}
                aria-current={isCurrent ? "page" : undefined}
                className={cn(
                  ROW,
                  "py-1 group-data-carded/row:bg-sidebar-row-hover group-data-carded/row:text-sidebar-foreground",
                  level > 1 && "min-h-7 text-xs",
                  isPressing(own) && "text-sidebar-foreground",
                  isCurrent && "bg-sidebar-row-active text-sidebar-foreground",
                  isLeaving && "pe-13.5 opacity-60 group-focus-within/row:opacity-100 group-hover/row:opacity-100",
                )}
                style={indented(level)}
                onDoubleClick={rename}
              >
                {row.children}
              </Link>
            </Tip>
          )}
          {renaming === undefined && fold}

          <div
            className={cn(
              "absolute top-1 end-1 flex items-center rounded-(--control-radius) bg-sidebar-row-hover opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 has-data-popup-open:opacity-100",
              renaming !== undefined && "invisible",
            )}
          >
            <RowAction branch={branch} isSnoozed={isSnoozed} />
          </div>
        </ContextMenu>
      </DraggableEntry>
      <UnderEntry id={id}>{children}</UnderEntry>
    </div>
  );
}

interface NameFieldProps {
  readonly title: string;
  readonly level: number;
  readonly renaming: Renaming;
}

/** Stays while one goes elsewhere in the app, so only who leaves the page is asked for what is typed in it. */
function NameField({ title, level, renaming: { label, isOffered, onDone } }: NameFieldProps) {
  const [typed, setTyped] = useState(title);
  useUnsaved(typed.trim() !== title, {
    name: label,
    isUnsaved: () => true,
    canBeSaved: () => true,
    save: () => Promise.resolve(true),
    discard: () => undefined,
    isLostWithPage: true,
  });

  return (
    <input
      autoFocus={!isOffered}
      value={typed}
      aria-label={label}
      className={cn(ROW, "w-full bg-sidebar-row-active text-sidebar-foreground ring-2 ring-ring ring-inset")}
      style={indented(level)}
      onChange={({ currentTarget }) => {
        setTyped(currentTarget.value);
      }}
      onFocus={(event) => {
        event.currentTarget.select();
      }}
      onBlur={(event) => {
        onDone(event.currentTarget.value);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          onDone(event.currentTarget.value);
        }
        if (event.key === "Escape") {
          onDone(undefined);
        }
      }}
    />
  );
}

/** Has a name typed in the place of the one in a row. `save` gets it without the space around it. */
function useRenaming(id: ProjectId, save: (typed: string) => void) {
  const [isRenaming, setIsRenaming] = useState(false);
  const { threadId } = useParams({ strict: false });
  const isAsked = useStore(namingNow, (asked) => asked.id === id && asked.at === threadId);

  const renaming: Renaming | undefined =
    isRenaming || isAsked
      ? {
          label: "Name",
          isOffered: !isRenaming,
          onDone: (typed) => {
            setIsRenaming(false);
            if (isAsked) {
              namingNow.setState(NOT_ASKED);
            }
            if (typed !== undefined) {
              save(typed.trim());
            }
          },
        }
      : undefined;

  return {
    renaming,
    rename: () => {
      setIsRenaming(true);
    },
  };
}

const KEEPS_OPEN = "Keep open: it doesn't settle this time";

/** What is done to rows again and again. */
function RowAction({ branch, isSnoozed }: Pick<BranchRowProps, "branch" | "isSnoozed">) {
  const { settle, keepOpen, wake } = useProjectChanges({ ...branch, branch });
  const isLeaving = branch.ending?._tag === "Leaving";
  const name = nameOf(branch);
  const SettleIcon = ICONS[settle.sign];
  const KeepIcon = ICONS.reopen;

  return isSnoozed ? (
    <Button size="icon-xs" variant="ghost-muted" aria-label={`Wake ${name}`} title="Wake now" onClick={wake}>
      <AlarmClockOffIcon />
    </Button>
  ) : (
    <>
      {isLeaving && (
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={`${keepOpen.label} ${name}`}
          title={KEEPS_OPEN}
          onClick={keepOpen.onSelect}
        >
          <KeepIcon />
        </Button>
      )}
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={`${settle.label} ${name}`}
        title={settle.sign === "settle" ? "Settle: you are done for now" : settle.label}
        onClick={settle.onSelect}
      >
        <SettleIcon />
      </Button>
    </>
  );
}
