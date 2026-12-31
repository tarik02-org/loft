import { ofDone, ofProject, ofSettled, ofThread } from "@loft/client/projects/homes";
import { useUpdateProject } from "@loft/client/queries/projects";
import { useUpdateThread } from "@loft/client/queries/threads";
import type * as Thread from "@loft/domain/Thread";
import { ContextMenu } from "@loft/ui/ContextMenu";
import { slides } from "@loft/ui/Slides";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { Tip } from "@loft/ui/Tip";
import { carded } from "@loft/ui/carded";
import { Button } from "@loft/ui/button";
import { useUnsaved } from "@loft/ui/unsaved";
import { cn } from "@loft/ui/utils";
import * as Elapsed from "@loft/utils/Elapsed";
import { wakeTime } from "@loft/utils/wallClock";
import { Link, useParams } from "@tanstack/react-router";
import { AlarmClockOffIcon } from "lucide-react";
import { Fragment, useState } from "react";
import type { ReactNode } from "react";

import { useFolds } from "@loft/client/finding/folds";
import { nameFrom } from "@loft/client/projects/branchFacts";
import { EndingWords } from "#/components/sidebar/EndingWords.tsx";
import { indented, ROW } from "#/components/sidebar/rowLook.ts";
import { DraftRows, useDraftHere } from "#/components/sidebar/DraftRows.tsx";
import { useThreadDrafts } from "@loft/client/drafts/useThreadDrafts";
import { ICONS, useProjectMenu, useThreadMenu } from "#/components/projects/menus.ts";
import { ThreadName } from "#/components/projects/ThreadName.tsx";
import { useProjectChanges } from "@loft/client/finding/projectChanges";
import { useThreadChanges } from "@loft/client/finding/threadChanges";
import { DraggableEntry, OpenEntry, UnderEntry } from "#/components/sidebar/SidebarDrag.tsx";
import { Listening, Marker } from "#/components/sidebar/marks.tsx";
import {
  awaitedIn,
  firstOf,
  isEmpty,
  namesakeOf,
  listeningOf,
  markIn,
  isBack,
  markOfThread,
  pathOf,
  presses,
  rowOf,
  rowsOfHelpers,
} from "@loft/client/projects/threadList";
import type { Branch, Helper, Helpers } from "@loft/client/projects/threadList";

interface FoldButtonProps {
  /** What it is known by as it goes to another place: `homes.ts`. */
  readonly name: string;
  readonly open: boolean;
  /** What is under it: the most pressing of that is told of while it is folded. */
  readonly holds: ReadonlyArray<Branch>;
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
    {!open && markIn(holds) !== undefined && <Marker mark={markIn(holds)} awaited={awaitedIn(holds)} />}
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
  /** Something goes on there, which a person may want to follow. */
  readonly isLively?: boolean;
  /** Where one is, though the link of the row leads elsewhere. */
  readonly isCurrent?: boolean;
  readonly isSmall?: boolean;
  /** A project without threads has only its page; one without open threads offers to begin one. */
  readonly to: { readonly threadId: Thread.ThreadId } | (Pick<Branch["project"], "id"> & { readonly isEmpty: boolean });
  /** What the card is of that comes as somebody points at it. */
  readonly card: Parameters<typeof carded>;
  readonly entries: () => ReadonlyArray<MenuEntry>;
  /** What is typed in the place of the name; none while nobody does. */
  readonly renaming: { readonly label: string; readonly onDone: (typed: string | undefined) => void } | undefined;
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
  isLively = false,
  isCurrent = false,
  isSmall = false,
  to,
  card,
  entries,
  renaming,
  onRename,
  fold,
  action,
  isLeaving = false,
}: RowProps) {
  const link =
    "threadId" in to
      ? ({ to: "/threads/$threadId", params: to } as const)
      : ({
          to: to.isEmpty ? "/projects/$projectId/about" : "/projects/$projectId",
          params: { projectId: to.id },
          search: {},
        } as const);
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
            {...link}
            // The row is dragged as we do it, not as a link.
            draggable={false}
            className={cn(
              ROW,
              "py-1 group-data-carded/row:bg-sidebar-row-hover group-data-carded/row:text-sidebar-foreground",
              isSmall && "min-h-7 text-xs",
              (isPressing || isLively) && "text-sidebar-foreground",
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

interface NameFieldProps extends Pick<RowProps, "level" | "title"> {
  readonly renaming: NonNullable<RowProps["renaming"]>;
}

/** Stays while one goes elsewhere in the app, so only who leaves the page is asked for what is typed in it. */
function NameField({ title, level, renaming: { label, onDone } }: NameFieldProps) {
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
      autoFocus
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
function useRenaming(label: string, save: (typed: string) => void) {
  const [isRenaming, setIsRenaming] = useState(false);
  const renaming: RowProps["renaming"] = isRenaming
    ? {
        label,
        onDone: (typed) => {
          setIsRenaming(false);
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

/** Of the threads of a project that it does not speak for itself with. */
function ThreadRow({
  branch,
  thread,
  level,
  now,
}: {
  readonly branch: Branch;
  readonly thread: Thread.Thread;
  readonly level: number;
  readonly now: number;
}) {
  const update = useUpdateThread(thread.id);
  const { threadId } = useParams({ strict: false });
  const { rename, renaming } = useRenaming("Title", (typed) => {
    if (typed !== "" && typed !== thread.title) {
      update.mutate({ title: typed }, { failed: "Couldn't rename the thread" });
    }
  });
  const entries = useThreadMenu(thread, { onRename: rename });
  const isSubagent = thread.parent !== null;
  // The one that is open is being looked at.
  const mark = markOfThread(branch, thread, thread.id === threadId);
  const end = branch.ends[thread.id];
  const isLeaving = end?.ending?._tag === "Leaving";
  const title = update.isPending ? (update.variables.title ?? thread.title) : thread.title;
  return (
    <OpenEntry id={thread.id} isStill={renaming !== undefined}>
      <Row
        isSmall
        name={ofThread(thread.id)}
        level={level}
        title={title}
        speaksFor={thread.id}
        to={{ threadId: thread.id }}
        card={["thread", thread.id]}
        entries={entries}
        isPressing={presses(mark)}
        isLively={isSubagent && mark !== undefined}
        isLeaving={isLeaving}
        below={
          end?.settledBecause ??
          (end?.isTold === true && end.ending !== undefined ? <EndingWords ending={end.ending} /> : undefined)
        }
        action={isLeaving && <ThreadAction branch={branch} thread={thread} />}
        time={isSubagent ? Elapsed.since(thread.updatedAt, now) : undefined}
        leading={
          <Marker
            mark={mark}
            awaited={branch.awaited[thread.id] ?? []}
            isFork={thread.forkedFrom !== null}
            subagent={isSubagent ? thread.state : undefined}
          />
        }
        renaming={renaming}
        onRename={rename}
      >
        <Listening state={branch.listening[thread.id]} />
      </Row>
    </OpenEntry>
  );
}

/** What is done to a thread that is about to settle by itself. */
function ThreadAction({ branch, thread }: { readonly branch: Branch; readonly thread: Thread.Thread }) {
  const { settle, keepOpen } = useThreadChanges()(thread, branch);
  return [keepOpen, settle].map((change) => {
    if (change === undefined) {
      return null;
    }
    const Icon = ICONS[change.sign];
    return (
      <Button
        key={change.label}
        size="icon-xs"
        variant="ghost-muted"
        aria-label={`${change.label} ${thread.title}`}
        title={change === settle ? change.label : KEEPS_OPEN}
        onClick={change.onSelect}
      >
        <Icon />
      </Button>
    );
  });
}

interface SettledThreadsProps {
  readonly branch: Branch;
  readonly level: number;
  readonly now: number;
}

/** Those that a person is done with, behind one line. The one that is open is not folded away with the others. */
function SettledThreads({ branch, level, now }: SettledThreadsProps) {
  const { threadId } = useParams({ strict: false });
  const [isOpen, setIsOpen] = useState(false);
  const draw = (thread: Thread.Thread) => (
    <ThreadRow key={thread.id} branch={branch} thread={thread} level={level + 1} now={now} />
  );
  return (
    <div className="[--sidebar-muted-foreground:var(--faint-foreground)]">
      {!isOpen && branch.settled.filter(({ id }) => id === threadId).map(draw)}
      <FoldButton
        name={ofSettled(branch.project.id)}
        open={isOpen}
        holds={[]}
        level={level}
        onToggle={() => {
          setIsOpen(!isOpen);
        }}
      >
        {branch.settled.length} settled
      </FoldButton>
      <Fold open={isOpen}>{branch.settled.map(draw)}</Fold>
    </div>
  );
}

interface HelperRowsProps {
  readonly branch: Branch;
  readonly helpers: Helpers;
  readonly level: number;
  readonly now: number;
}

/** The subagents of a thread, or of one of them. */
function HelperRows({ branch, helpers, level, now }: HelperRowsProps) {
  const { threadId } = useParams({ strict: false });
  const [showsAll, setShowsAll] = useState(false);
  const draw = (helper: Helper) => (
    <Fragment key={helper.thread.id}>
      <ThreadRow branch={branch} thread={helper.thread} level={level} now={now} />
      <HelperRows branch={branch} helpers={helper} level={level + 1} now={now} />
    </Fragment>
  );
  const { shown, folded, ofFolded } = rowsOfHelpers(helpers, threadId);
  if (folded.length === 0) {
    return shown.map(draw);
  }
  return (
    <>
      {shown.map(draw)}
      {/* The one that is open is not folded away with the others. */}
      {!showsAll && ofFolded.map(draw)}
      <FoldButton
        name={`helpers:${folded[0]?.thread.parent?.threadId}`}
        open={showsAll}
        holds={[]}
        level={level}
        onToggle={() => {
          setShowsAll(!showsAll);
        }}
      >
        {folded.length} done
      </FoldButton>
      <Fold open={showsAll}>{folded.map(draw)}</Fold>
    </>
  );
}

interface ProjectRowsProps {
  readonly branch: Branch;
  readonly level?: number;
  readonly now: number;
  /** Whether it stands by itself, and not under what it is inside of. */
  readonly isApart?: boolean;
  readonly isSnoozed?: boolean;
}

/** A project, with its threads where there are several, and what is inside of it. */
export function ProjectRows({ branch, level = 1, now, isApart = false, isSnoozed = false }: ProjectRowsProps) {
  const { project, threads, settled, children, done, isSettled, within, updatedAt } = branch;
  const { threadId, projectId } = useParams({ strict: false });
  const draftHere = useDraftHere();
  const drafts = useThreadDrafts(({ at }) => at === project.id, draftHere);
  const update = useUpdateProject(project.id);
  const [folds, setFolds] = useFolds();
  const [showsDone, setShowsDone] = useState(false);
  const { rename, renaming } = useRenaming("Name", (typed) => {
    if (typed !== project.name) {
      update.mutate({ name: nameFrom(typed) }, { failed: "Couldn't rename the project" });
    }
  });
  const entries = useProjectMenu(branch, { onRename: rename });
  const row = rowOf(branch, { folds, level, at: draftHere === undefined ? { threadId, projectId } : {} });
  const { isFoldable, isOpen, mark, awaited, open, ofOnly } = row;
  const isLeaving = branch.ending?._tag === "Leaving";
  const first = firstOf(branch);
  const name = update.isPending ? (update.variables.name ?? project.name) : project.name;
  return (
    <div>
      <DraggableEntry
        id={project.id}
        isStill={renaming !== undefined}
        onHeld={
          isFoldable && !isOpen
            ? () => {
                setFolds((current) => ({ ...current, [project.id]: true }));
              }
            : undefined
        }
      >
        <Row
          name={ofProject(project.id)}
          level={level}
          title={name}
          speaksFor={namesakeOf(branch) ?? (threads.length === 1 ? threads[0]?.id : undefined)}
          to={open === undefined ? { id: project.id, isEmpty: isEmpty(branch) } : { threadId: open }}
          card={isFoldable || open === undefined ? ["project", project.id] : ["thread", open]}
          entries={entries}
          isPressing={presses(mark)}
          isCurrent={row.isCurrent}
          below={
            isApart && within.length > 0
              ? pathOf(within)
              : (branch.settledBecause ??
                (branch.isTold && branch.ending !== undefined ? <EndingWords ending={branch.ending} /> : undefined))
          }
          isLeaving={isLeaving}
          time={isSnoozed ? wakeTime(project.snoozedUntil ?? now, now) : Elapsed.since(updatedAt, now)}
          leading={
            isFoldable ? (
              <span className="size-3 shrink-0" />
            ) : (
              <Marker
                mark={mark}
                awaited={awaited}
                isBack={isBack(project, now)}
                isFork={(first?.forkedFrom ?? null) !== null}
              />
            )
          }
          renaming={renaming}
          onRename={rename}
          fold={
            isFoldable && (
              <button
                type="button"
                aria-expanded={isOpen}
                aria-label={`${isOpen ? "Fold" : "Unfold"} ${name}`}
                className="absolute inset-y-0 start-0 flex w-7 cursor-pointer items-center justify-end rounded-(--control-radius) text-sidebar-muted-foreground outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                style={{ width: `calc(${String(indented(level).paddingInlineStart)} + var(--spacing) * 3.5)` }}
                onClick={() => {
                  setFolds((current) => ({ ...current, [project.id]: !isOpen }));
                }}
              >
                <FoldChevron isOpen={isOpen} className="me-0.5 size-3 shrink-0" />
              </button>
            )
          }
          action={<RowAction branch={branch} isSnoozed={isSnoozed} />}
        >
          {isFoldable && mark !== undefined && <Marker mark={mark} awaited={awaited} isBack={isBack(project, now)} />}
          {threads.length < 2 && <Listening state={listeningOf(branch)} />}
        </Row>
      </DraggableEntry>
      <UnderEntry id={project.id}>
        <Fold open={row.isBelow || (!isFoldable && drafts.length > 0)}>
          {ofOnly !== undefined && <HelperRows branch={branch} helpers={ofOnly} level={level + 1} now={now} />}
          {threads.length > 1 &&
            threads.map((thread) => (
              <Fragment key={thread.id}>
                <ThreadRow branch={branch} thread={thread} level={level + 1} now={now} />
                <HelperRows branch={branch} helpers={row.helpers(thread)} level={level + 2} now={now} />
              </Fragment>
            ))}
          {/* As the threads beside them, in the order they were begun, and as projects, the last one first. */}
          <DraftRows
            drafts={drafts.filter(({ isBeside }) => isBeside).toReversed()}
            level={level + 1}
            projectId={project.id}
          />
          {isFoldable && settled.length > 0 && <SettledThreads branch={branch} level={level + 1} now={now} />}
          <DraftRows drafts={drafts.filter(({ isBeside }) => !isBeside)} level={level + 1} />
          {children.map((child) => (
            <ProjectRows key={child.project.id} branch={child} level={level + 1} now={now} />
          ))}
          {done.length > 0 && (
            <>
              <FoldButton
                name={ofDone(project.id)}
                open={showsDone}
                holds={done}
                level={level + 1}
                onToggle={() => {
                  setShowsDone(!showsDone);
                }}
              >
                {done.length} done
              </FoldButton>
              <Fold open={showsDone}>
                <div className={cn(!isSettled && "[--sidebar-muted-foreground:var(--faint-foreground)]")}>
                  {done.map((child) => (
                    <ProjectRows key={child.project.id} branch={child} level={level + 1} now={now} />
                  ))}
                </div>
              </Fold>
            </>
          )}
        </Fold>
      </UnderEntry>
    </div>
  );
}

/** The one thing that is done to projects again and again. */
function RowAction({ branch, isSnoozed }: { readonly branch: Branch; readonly isSnoozed: boolean }) {
  const { settle, keepOpen, wake } = useProjectChanges({ ...branch, branch });
  const { name } = branch.project;
  const SettleIcon = ICONS[settle.sign];
  const KeepIcon = ICONS[keepOpen.sign];
  return isSnoozed ? (
    <Button size="icon-xs" variant="ghost-muted" aria-label={`Wake ${name}`} title="Wake now" onClick={wake}>
      <AlarmClockOffIcon />
    </Button>
  ) : (
    <>
      {branch.ending?._tag === "Leaving" && (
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
        title={branch.isSettled ? settle.label : "Settle: you are done for now"}
        onClick={settle.onSelect}
      >
        <SettleIcon />
      </Button>
    </>
  );
}
