import { ofDone, ofProject } from "@loft/client/projects/homes";
import type { ProjectId } from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import { ContextMenu } from "@loft/ui/ContextMenu";
import { slides } from "@loft/ui/Slides";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { ButtonDot } from "@loft/ui/ButtonDot";
import { Tip } from "@loft/ui/Tip";
import { carded } from "@loft/ui/carded";
import { Button } from "@loft/ui/button";
import { useUnsaved } from "@loft/ui/unsaved";
import { cn } from "@loft/ui/utils";
import * as Elapsed from "@loft/utils/Elapsed";
import { wakeTime } from "@loft/utils/wallClock";
import { Link, useParams } from "@tanstack/react-router";
import { AlarmClockOffIcon, FolderIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";
import { useStore } from "zustand";

import { useFolds } from "@loft/client/finding/folds";
import { namingNow, NOT_ASKED, useRenameRow } from "@loft/client/finding/renaming";
import { EndingWords } from "#/components/sidebar/EndingWords.tsx";
import { indented, ROW } from "#/components/sidebar/rowLook.ts";
import { DraftRows, useDraftHere } from "#/components/sidebar/DraftRows.tsx";
import { useThreadDrafts } from "@loft/client/drafts/useThreadDrafts";
import { ICONS, useProjectMenu } from "#/components/projects/menus.ts";
import { ThreadName } from "#/components/projects/ThreadName.tsx";
import { useProjectChanges } from "@loft/client/finding/projectChanges";
import { DraggableEntry, UnderEntry } from "#/components/sidebar/SidebarDrag.tsx";
import { Sign } from "#/components/sidebar/marks.tsx";
import { aloneIn, leadOfRow, nameOf, standAmong, standIn } from "@loft/client/projects/listed";
import { isPressing as asksForLook } from "@loft/client/projects/standing";
import type { Stand } from "@loft/client/projects/standing";
import { everyBranch, isAt, isEmpty, isUnfolded, pathOf } from "@loft/client/projects/threadList";
import type { Branch } from "@loft/client/projects/threadList";

interface FoldButtonProps {
  /** What it is known by as it goes to another place: `homes.ts`. */
  readonly name: string;
  readonly open: boolean;
  /** The most pressing of what is under it, which is told of while it is folded. */
  readonly holds?: Stand | undefined;
  /** At its end, where its name does not say it. */
  readonly count?: number;
  readonly level?: number;
  readonly children: ReactNode;
  readonly onToggle: () => void;
}

/** A row that has nothing but what is under it. */
export const FoldButton = ({ name, open, holds, count, level = 1, children, onToggle }: FoldButtonProps) => (
  <button
    type="button"
    {...slides(name)}
    aria-expanded={open}
    className={cn(ROW, "min-h-7 w-full min-w-0 cursor-pointer gap-1.5 text-xs font-medium")}
    style={indented(level)}
    onClick={onToggle}
  >
    <FoldChevron isOpen={open} className="size-3 shrink-0" />
    <span className="truncate">{children}</span>
    {!open && holds !== undefined && <Sign stand={holds} />}
    {count !== undefined && <span className="ms-auto font-normal tabular-nums text-faint-foreground">{count}</span>}
  </button>
);

interface RowProps {
  /** What it is known by as it goes to another place. */
  readonly name: string;
  readonly level: number;
  readonly title: string;
  /** The thread that is called so, if it is one. */
  readonly speaksFor: Thread.ThreadId | undefined;
  /** What is before it, in the room of a marker. */
  readonly leading: ReactNode;
  readonly children?: ReactNode;
  /** Under its name: what it is inside of, why it is settled, or what becomes of it. */
  readonly below?: ReactNode;
  readonly time?: string | undefined;
  readonly isPressing: boolean;
  /** Where one is, though the link of the row leads elsewhere. */
  readonly isCurrent?: boolean;
  readonly isSmall?: boolean;
  readonly isProject?: boolean;
  /** A project without threads has only its page. */
  readonly to: { readonly threadId: Thread.ThreadId } | (Pick<Branch["project"], "id"> & { readonly isEmpty: boolean });
  /** What the card is of that comes as somebody points at it. */
  readonly card: Parameters<typeof carded>;
  readonly entries: () => ReadonlyArray<MenuEntry>;
  /** What is typed in the place of the name; none while nobody does. */
  readonly renaming:
    | {
        readonly label: string;
        /** Whether nobody has asked for it, so that it takes the focus from nothing. */
        readonly isOffered: boolean;
        readonly onDone: (typed: string | undefined) => void;
      }
    | undefined;
  readonly onRename: () => void;
  /** Over the leading one, for what is folded with it. */
  readonly fold?: ReactNode;
  readonly action?: ReactNode;
  /** It will be out of the list soon: fainter than the others, and with two actions, for which the words make room. */
  readonly isLeaving?: boolean;
}

function Row({
  name,
  level,
  title,
  speaksFor,
  leading,
  children,
  below,
  time,
  isPressing,
  isCurrent = false,
  isSmall = false,
  isProject = false,
  to,
  card,
  entries,
  renaming,
  onRename,
  fold,
  action,
  isLeaving = false,
}: RowProps) {
  return (
    <ContextMenu
      entries={entries}
      render={
        <div {...slides(name)} {...(renaming === undefined ? carded(...card) : {})} className="group/row relative" />
      }
    >
      {/* In the row, whose menu would take the focus from it if it went away with the rest. */}
      {renaming !== undefined ? (
        <NameField title={title} level={level} renaming={renaming} />
      ) : (
        <Tip says={title} whenCut side="right">
          <Link
            {...linkTo(to)}
            // The row is dragged as we do it, not as a link.
            draggable={false}
            aria-current={isCurrent ? "page" : undefined}
            className={cn(
              ROW,
              "py-1 group-data-carded/row:bg-sidebar-row-hover group-data-carded/row:text-sidebar-foreground",
              isSmall && "min-h-7 text-xs",
              isPressing && "text-sidebar-foreground",
              isCurrent && "bg-sidebar-row-active text-sidebar-foreground",
              isLeaving &&
                "opacity-60 group-focus-within/row:pe-13.5 group-focus-within/row:opacity-100 group-hover/row:pe-13.5 group-hover/row:opacity-100",
            )}
            style={indented(level)}
            onDoubleClick={onRename}
          >
            {leading}
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                {isProject && <FolderIcon aria-label="Project" className="size-3.5 shrink-0 text-faint-foreground" />}
                <ThreadName of={speaksFor} className={cn("truncate", isPressing && "font-medium")}>
                  {title}
                </ThreadName>
                {children}
              </span>
              {below !== undefined && <span className="block truncate text-xs text-faint-foreground">{below}</span>}
            </span>
            {time !== undefined && (
              <span
                className={cn(
                  "shrink-0 text-xs tabular-nums text-faint-foreground",
                  action !== undefined && "group-focus-within/row:opacity-0 group-hover/row:opacity-0",
                )}
              >
                {time}
              </span>
            )}
          </Link>
        </Tip>
      )}
      {renaming === undefined && fold}
      <div
        className={cn(
          "absolute inset-y-0 end-1 flex items-center opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 has-data-popup-open:opacity-100",
          renaming !== undefined && "invisible",
        )}
      >
        {action}
      </div>
    </ContextMenu>
  );
}

const linkTo = (to: RowProps["to"]) =>
  "threadId" in to
    ? ({ to: "/threads/$threadId", params: to } as const)
    : ({
        to: to.isEmpty ? "/projects/$projectId/about" : "/projects/$projectId",
        params: { projectId: to.id },
        search: {},
      } as const);

interface NameFieldProps extends Pick<RowProps, "level" | "title"> {
  readonly renaming: NonNullable<RowProps["renaming"]>;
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
  const renaming: RowProps["renaming"] =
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

interface BranchRowsProps {
  readonly branch: Branch;
  readonly level?: number;
  readonly now: number;
  /** Whether it stands by itself, and not under what it is inside of. */
  readonly isApart?: boolean;
  readonly isSnoozed?: boolean;
}

/** A project, or a thread that is alone in its own, with all that is below it. */
export function BranchRows({ branch, level = 1, now, isApart = false, isSnoozed = false }: BranchRowsProps) {
  const { project, children, done, within, updatedAt, ending } = branch;
  const { id } = project;
  const { threadId, projectId } = useParams({ strict: false });
  const draftHere = useDraftHere();
  const at = draftHere === undefined ? { threadId, projectId } : { projectId };
  const drafts = useThreadDrafts(({ at: place, isBeside }) => !isBeside && place === id, draftHere);
  const [folds, setFolds] = useFolds();
  const [showsDone, setShowsDone] = useState(false);
  const renameRow = useRenameRow();
  const { rename, renaming } = useRenaming(id, (typed) => {
    renameRow(branch, typed);
  });
  const entries = useProjectMenu(branch, { onRename: rename });
  const canFold = children.length + done.length > 0;
  const isOpen = canFold && isUnfolded(folds, project, level);
  const fold = (next: boolean) => {
    setFolds((current) => ({ ...current, [id]: next }));
  };
  const lead = leadOfRow(branch, at);
  const alone = aloneIn(branch);
  const name = nameOf(branch);
  const own = standIn(branch, at, now);
  const below = isOpen ? undefined : standAmong(children, at, now);
  const draw = (one: Branch) => <BranchRows key={one.project.id} branch={one} level={level + 1} now={now} />;
  return (
    <div>
      <DraggableEntry
        id={id}
        isStill={renaming !== undefined}
        onHeld={
          canFold && !isOpen
            ? () => {
                fold(true);
              }
            : undefined
        }
      >
        <Row
          name={ofProject(id)}
          isSmall={level > 1}
          isProject={branch.isProject}
          level={level}
          title={name}
          speaksFor={alone?.id}
          to={lead === undefined ? { id, isEmpty: isEmpty(branch) } : { threadId: lead }}
          card={alone === undefined ? ["project", id] : ["thread", alone.id]}
          entries={entries}
          isPressing={asksForLook(own)}
          isCurrent={isAt(branch, at) || (canFold && !isOpen && everyBranch(children).some((one) => isAt(one, at)))}
          below={
            isApart && within.length > 0
              ? pathOf(within)
              : (branch.settledBecause ??
                (branch.isTold && ending !== undefined ? <EndingWords ending={ending} /> : undefined))
          }
          isLeaving={ending?._tag === "Leaving"}
          time={
            isSnoozed
              ? wakeTime(project.snoozedUntil ?? now, now)
              : level === 1
                ? Elapsed.since(updatedAt, now)
                : undefined
          }
          leading={canFold ? <span className="size-3 shrink-0" /> : <Sign stand={own} />}
          renaming={renaming}
          onRename={rename}
          fold={
            canFold && (
              <button
                type="button"
                aria-expanded={isOpen}
                aria-label={`${isOpen ? "Fold" : "Unfold"} ${name}${below?.state === "needsYou" ? ". Something there needs you" : ""}`}
                className="absolute inset-y-0 start-0 flex w-7 cursor-pointer items-center justify-end rounded-(--control-radius) text-sidebar-muted-foreground outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                style={{ width: `calc(${String(indented(level).paddingInlineStart)} + var(--spacing) * 3.5)` }}
                onClick={() => {
                  fold(!isOpen);
                }}
              >
                <span className="relative -me-0.5 flex size-5 shrink-0 items-center justify-center">
                  <FoldChevron isOpen={isOpen} className="size-3" />
                  {asksForLook(below) && <ButtonDot tone={below?.state === "needsYou" ? "asks" : "new"} />}
                </span>
              </button>
            )
          }
          action={<RowAction branch={branch} isSnoozed={isSnoozed} />}
        >
          {canFold && own !== undefined && <Sign stand={own} />}
        </Row>
      </DraggableEntry>
      <UnderEntry id={id}>
        <Fold open={canFold ? isOpen : drafts.length > 0}>
          {children.map(draw)}
          <DraftRows drafts={drafts} level={level + 1} />
          {done.length > 0 && (
            <div className="[--sidebar-muted-foreground:var(--faint-foreground)]">
              {/* The one that is open is not folded away with the others. */}
              {!showsDone && done.filter((one) => isAt(one, at)).map(draw)}
              <FoldButton
                name={ofDone(id)}
                open={showsDone}
                level={level + 1}
                onToggle={() => {
                  setShowsDone(!showsDone);
                }}
              >
                {done.length} settled
              </FoldButton>
              <Fold open={showsDone}>{done.map(draw)}</Fold>
            </div>
          )}
        </Fold>
      </UnderEntry>
    </div>
  );
}

/** What is done to rows again and again. */
function RowAction({ branch, isSnoozed }: Pick<BranchRowsProps, "branch" | "isSnoozed">) {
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
