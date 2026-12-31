import { ofDone, ofProject, ofSettled, ofThread } from "@loft/client/projects/homes";
import { firstOf, isEmpty, markOfThread, namesakeOf, pathOf, presses, rowOf } from "@loft/client/projects/threadList";
import type { Branch, End } from "@loft/client/projects/threadList";
import { useThreadChanges } from "@loft/client/finding/threadChanges";
import { useThreadDrafts } from "@loft/client/drafts/useThreadDrafts";
import type { BegunThread } from "@loft/client/drafts/threadDrafts";
import type { ProjectId } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { Button } from "@loft/ui/button";
import { slides } from "@loft/ui/Slides";
import { Spinner } from "@loft/ui/spinner";
import { cn } from "@loft/ui/utils";
import * as Elapsed from "@loft/utils/Elapsed";
import { wakeTime } from "@loft/utils/wallClock";
import { EllipsisIcon, SquarePenIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import { cardOfProject, cardOfThread } from "#/components/cards/PhoneCard.tsx";
import { Holding } from "#/components/phone/Holding.tsx";
import { SwipeRow } from "#/components/phone/SwipeRow.tsx";
import { useDoings } from "#/components/phone/useDoings.ts";
import { PluginMarks } from "#/components/plugins/PluginControls.tsx";
import { GIVES_WAY, PhoneRow, toThread, WorksWith } from "#/components/phone/ThreadRow.tsx";
import { ICONS, useThreadMenu } from "#/components/projects/menus.ts";
import { useDraftRow } from "#/components/sidebar/DraftRows.tsx";
import { EndingWords, NextWords } from "#/components/sidebar/EndingWords.tsx";
import { Listening, Marker } from "#/components/sidebar/marks.tsx";
import { useFolds } from "@loft/client/finding/folds";

/** What unfolds, with how many there are in it. */
export function FoldRow({
  name,
  title,
  count,
  mark,
  isOpen,
  isLeaving = false,
  onToggle,
  end,
}: {
  /** Without it, what it is in has one. */
  readonly name?: string;
  readonly title: string;
  readonly count?: number;
  readonly mark?: ReactNode;
  readonly isOpen: boolean;
  readonly isLeaving?: boolean;
  readonly onToggle: () => void;
  readonly end?: ReactNode;
}) {
  return (
    <div {...(name === undefined ? {} : slides(name))} className="flex items-center">
      <button
        type="button"
        aria-expanded={isOpen}
        className={cn(
          "flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-2 text-start text-base font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-accent",
          isLeaving && "opacity-60",
        )}
        onClick={onToggle}
      >
        <span className="flex w-4.5 shrink-0 justify-center text-muted-foreground">
          <FoldChevron isOpen={isOpen} className="size-4" />
        </span>
        <span className="min-w-0 truncate">{title}</span>
        {mark}
        {count !== undefined && (
          <span className="ms-auto text-sm font-normal text-faint-foreground tabular-nums">{count}</span>
        )}
      </button>
      {end}
    </div>
  );
}

export function PhoneDraftRow({
  draft,
  projectId,
}: {
  readonly draft: BegunThread;
  readonly projectId?: ProjectId | undefined;
}) {
  const { title, link, entries } = useDraftRow({ draft, projectId });
  return (
    <PhoneRow
      name={`draft:${draft.id}`}
      title={title}
      to={{ ...link, search: { draft: draft.id } }}
      mark={draft.isStarting ? <Spinner size="sm" /> : <SquarePenIcon aria-hidden className="size-3.5" />}
      entries={entries}
      below={draft.isStarting ? "Starting" : "Draft"}
    />
  );
}

/** Of the threads of a project that it does not speak for itself with. */
function ThreadRow({
  branch,
  thread,
  now,
}: {
  readonly branch: Branch;
  readonly thread: Thread;
  readonly now: number;
}) {
  const { settle } = useThreadChanges()(thread, branch);
  const mark = markOfThread(branch, thread);
  const end = branch.ends[thread.id];
  return (
    <PhoneRow
      name={ofThread(thread.id)}
      title={thread.title}
      speaksFor={thread.id}
      to={toThread(thread)}
      mark={<Marker mark={mark} awaited={branch.awaited[thread.id] ?? []} isFork={thread.forkedFrom !== null} />}
      time={Elapsed.since(thread.updatedAt, now)}
      isPressing={presses(mark)}
      isLeaving={end?.ending?._tag === "Leaving"}
      entries={useThreadMenu(thread)}
      card={cardOfThread(thread)}
      swipe={(more) => ({
        start: {
          label: settle.label,
          icon: ICONS[settle.sign],
          tone: "good",
          run: settle.onSelect,
        },
        end: [{ label: "More", icon: EllipsisIcon, tone: "plain", run: more }],
      })}
      aside={<PluginMarks thread={thread} project={branch.project} />}
      below={
        <>
          {end !== undefined && <SaidOf end={end} />}
          <WorksWith thread={thread} project={branch.project} />
          <Listening state={branch.listening[thread.id]} />
        </>
      }
    />
  );
}

/** What its work has come to, unless the mark of a plugin at the end of the line says that, and what comes next. */
function SaidOf({ end: { settledBecause, isTold, ending } }: { readonly end: End }) {
  if (settledBecause !== undefined) {
    return <span className="min-w-0 truncate group-has-data-tells-outcome/below:hidden">{settledBecause}</span>;
  }
  return (
    isTold &&
    ending !== undefined && (
      <span className="min-w-0 truncate">
        <span className="group-has-data-tells-outcome/below:hidden">{ending.because} · </span>
        <NextWords ending={ending} />
      </span>
    )
  );
}

interface ProjectRowsProps {
  readonly branch: Branch;
  readonly now: number;
  readonly level?: number;
  /** Whether it stands by itself, and not under what it is inside of. */
  readonly isApart?: boolean;
  readonly isSnoozed?: boolean;
  /** Those that stand above all, as they wait for the person. They are not here a second time. */
  readonly above?: ReadonlySet<string>;
}

const NONE: ReadonlySet<string> = new Set();

/** A project as one row with its only thread, or with all of them under it, and what is inside of it. */
export function ProjectRows({
  branch,
  now,
  level = 1,
  isApart = false,
  isSnoozed = false,
  above = NONE,
}: ProjectRowsProps) {
  const { project, children, done, threads, settled, within, updatedAt } = branch;
  const said =
    branch.settledBecause ??
    (branch.isTold && branch.ending !== undefined ? <EndingWords ending={branch.ending} /> : undefined);
  const isLeaving = branch.ending?._tag === "Leaving";
  const [folds, setFolds] = useFolds();
  const [showsDone, setShowsDone] = useState(false);
  const [showsSettled, setShowsSettled] = useState(false);
  const { entries, quick, swipe } = useDoings(branch, now);
  const drafts = useThreadDrafts(({ at }) => at === project.id);
  const { isFoldable, isOpen, mark, awaited, only, open: lead } = rowOf(branch, { folds, level, at: {} });
  const first = firstOf(branch);
  const inside = drafts.map((draft) => <PhoneDraftRow key={draft.id} draft={draft} projectId={project.id} />);
  if (!isFoldable) {
    return (
      <>
        {!(only !== undefined && above.has(only.id)) && (
          <PhoneRow
            name={ofProject(project.id)}
            isLeaving={isLeaving}
            title={project.name}
            speaksFor={namesakeOf(branch) ?? first?.id}
            to={
              first !== undefined
                ? toThread(first)
                : lead !== undefined
                  ? toThread({ id: lead })
                  : {
                      to: isEmpty(branch) ? "/projects/$projectId/about" : "/projects/$projectId",
                      params: { projectId: project.id },
                      search: {},
                    }
            }
            mark={<Marker mark={mark} awaited={awaited} isFork={(first?.forkedFrom ?? null) !== null} />}
            time={isSnoozed ? wakeTime(project.snoozedUntil ?? now, now) : Elapsed.since(updatedAt, now)}
            isPressing={presses(mark)}
            entries={entries}
            quick={quick}
            card={first === undefined ? cardOfProject(project) : cardOfThread(first)}
            swipe={swipe}
            aside={first !== undefined && <PluginMarks thread={first} project={project} />}
            below={
              <>
                {isApart && within.length > 0 && <span className={GIVES_WAY}>{pathOf(within)}</span>}
                <SaidOf end={branch} />
                {first !== undefined && <WorksWith thread={first} project={project} />}
                {only !== undefined && <Listening state={branch.listening[only.id]} />}
              </>
            }
          />
        )}
        {inside}
      </>
    );
  }
  return (
    <div>
      <Holding
        name={ofProject(project.id)}
        title={project.name}
        entries={entries}
        quick={quick}
        card={cardOfProject(project)}
      >
        {(open) => (
          <SwipeRow {...swipe(open)}>
            <FoldRow
              title={project.name}
              count={threads.length + children.length}
              isLeaving={isLeaving}
              mark={
                <>
                  {!isOpen && mark !== undefined && <Marker mark={mark} awaited={awaited} />}
                  {said !== undefined && (
                    <span className="min-w-0 truncate text-sm font-normal text-faint-foreground">{said}</span>
                  )}
                </>
              }
              isOpen={isOpen}
              onToggle={() => {
                setFolds((current) => ({ ...current, [project.id]: !isOpen }));
              }}
              end={
                <Button
                  size="icon"
                  variant="ghost-muted"
                  className="size-11"
                  aria-label={`More of ${project.name}`}
                  onClick={open}
                >
                  <EllipsisIcon className="size-4.5" />
                </Button>
              }
            />
          </SwipeRow>
        )}
      </Holding>
      <Fold open={isOpen}>
        <div className="ms-4 border-s border-edge ps-1">
          {threads
            .filter(({ id }) => !above.has(id))
            .map((thread) => (
              <ThreadRow key={thread.id} branch={branch} thread={thread} now={now} />
            ))}
          {inside}
          {settled.length > 0 && (
            <>
              <FoldRow
                name={ofSettled(project.id)}
                title="Settled threads"
                count={settled.length}
                isOpen={showsSettled}
                onToggle={() => {
                  setShowsSettled(!showsSettled);
                }}
              />
              <Fold open={showsSettled}>
                {settled.map((thread) => (
                  <ThreadRow key={thread.id} branch={branch} thread={thread} now={now} />
                ))}
              </Fold>
            </>
          )}
          {children.map((child) => (
            <ProjectRows key={child.project.id} branch={child} now={now} level={level + 1} above={above} />
          ))}
          {done.length > 0 && (
            <>
              <FoldRow
                name={ofDone(project.id)}
                title="Settled"
                count={done.length}
                isOpen={showsDone}
                onToggle={() => {
                  setShowsDone(!showsDone);
                }}
              />
              <Fold open={showsDone}>
                {done.map((child) => (
                  <ProjectRows key={child.project.id} branch={child} now={now} level={level + 1} above={above} />
                ))}
              </Fold>
            </>
          )}
        </div>
      </Fold>
    </div>
  );
}
