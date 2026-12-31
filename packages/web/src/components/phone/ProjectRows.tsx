import { useIsUnsure } from "@loft/client/connection/connection";
import { ofDone, ofProject } from "@loft/client/projects/homes";
import { aloneIn, leadOfRow, nameOf, standAmong, standIn } from "@loft/client/projects/listed";
import { isFailedWorking, isPressing, standWords, whileUnsure } from "@loft/client/projects/standing";
import { isEmpty, isUnfolded, pathOf } from "@loft/client/projects/threadList";
import type { Branch, End } from "@loft/client/projects/threadList";
import { useThreadDrafts } from "@loft/client/drafts/useThreadDrafts";
import type { BegunThread } from "@loft/client/drafts/threadDrafts";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { ButtonDot } from "@loft/ui/ButtonDot";
import { slides } from "@loft/ui/Slides";
import { Spinner } from "@loft/ui/spinner";
import { cn } from "@loft/ui/utils";
import * as Elapsed from "@loft/utils/Elapsed";
import { wakeTime } from "@loft/utils/wallClock";
import { SquarePenIcon } from "lucide-react";
import { useState } from "react";

import { cardOfProject, cardOfThread } from "#/components/cards/PhoneCard.tsx";
import { useDoings } from "#/components/phone/useDoings.ts";
import { PluginMarks } from "#/components/plugins/PluginControls.tsx";
import { GIVES_WAY, PhoneRow, toThread, WorksWith } from "#/components/phone/ThreadRow.tsx";
import { useDraftRow } from "#/components/sidebar/DraftRows.tsx";
import { NextWords } from "#/components/sidebar/EndingWords.tsx";
import { Sign } from "#/components/sidebar/marks.tsx";
import { useFolds } from "@loft/client/finding/folds";

/** What unfolds, with how many there are in it. */
export function FoldRow({
  name,
  title,
  count,
  isOpen,
  onToggle,
}: {
  readonly name: string;
  readonly title: string;
  readonly count: number;
  readonly isOpen: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <div {...slides(name)} className="flex items-center">
      <button
        type="button"
        aria-expanded={isOpen}
        className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-2 text-start text-base font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-accent"
        onClick={onToggle}
      >
        <span className="flex w-4.5 shrink-0 justify-center text-muted-foreground">
          <FoldChevron isOpen={isOpen} className="size-4" />
        </span>
        <span className="min-w-0 truncate">{title}</span>
        <span className="ms-auto text-sm font-normal text-faint-foreground tabular-nums">{count}</span>
      </button>
    </div>
  );
}

export function PhoneDraftRow({ draft }: { readonly draft: BegunThread }) {
  const { title, link, entries } = useDraftRow(draft);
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

interface BranchRowsProps {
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

/** A project, or a thread that is alone in its own, with all that is below it. */
export function BranchRows({
  branch,
  now,
  level = 1,
  isApart = false,
  isSnoozed = false,
  above = NONE,
}: BranchRowsProps) {
  const { project, threads, children, done, within, updatedAt } = branch;
  const { id } = project;
  const [folds, setFolds] = useFolds();
  const [showsDone, setShowsDone] = useState(false);
  const { entries, quick, swipe } = useDoings(branch, now);
  const drafts = useThreadDrafts(({ at, isBeside }) => !isBeside && at === id);
  const canFold = children.length + done.length > 0;
  const isOpen = canFold && isUnfolded(folds, project, level);
  const lead = leadOfRow(branch, {});
  const alone = aloneIn(branch);
  const name = nameOf(branch);
  const own = standIn(branch, {}, now);
  const shown = useIsUnsure() ? whileUnsure(own) : own;
  const below = isOpen ? undefined : standAmong(children, {}, now);
  const draw = (one: Branch) => (
    <BranchRows key={one.project.id} branch={one} now={now} level={level + 1} above={above} />
  );
  const isAbove = alone !== undefined && above.has(alone.id) && !canFold;
  return (
    <>
      {!isAbove && (
        <PhoneRow
          name={ofProject(id)}
          isLeaving={branch.ending?._tag === "Leaving"}
          title={name}
          isProject={branch.isProject}
          speaksFor={alone?.id}
          to={
            lead !== undefined
              ? toThread({ id: lead })
              : {
                  to: isEmpty(branch) ? "/projects/$projectId/about" : "/projects/$projectId",
                  params: { projectId: id },
                  search: {},
                }
          }
          mark={canFold ? undefined : <Sign stand={own} />}
          fold={
            canFold && (
              <button
                type="button"
                aria-expanded={isOpen}
                aria-label={`${isOpen ? "Fold" : "Unfold"} ${name}${below?.state === "needsYou" ? ". Something there needs you" : ""}`}
                className="absolute inset-y-0 start-0 flex w-9 cursor-pointer items-start justify-center rounded-(--control-radius) pt-3 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                onClick={() => {
                  setFolds((current) => ({ ...current, [id]: !isOpen }));
                }}
              >
                <span className="relative -mt-1 flex size-6 items-center justify-center">
                  <FoldChevron isOpen={isOpen} className="size-4" />
                  {isPressing(below) && <ButtonDot tone={below?.state === "needsYou" ? "asks" : "new"} />}
                </span>
              </button>
            )
          }
          after={canFold && <Sign stand={own} />}
          time={isSnoozed ? wakeTime(project.snoozedUntil ?? now, now) : Elapsed.since(updatedAt, now)}
          isPressing={isPressing(own)}
          entries={entries}
          quick={quick}
          card={alone === undefined ? cardOfProject(project) : cardOfThread(alone)}
          swipe={swipe}
          aside={alone !== undefined && <PluginMarks thread={alone} project={project} />}
          below={
            <>
              {isApart && within.length > 0 && <span className={GIVES_WAY}>{pathOf(within)}</span>}
              <SaidOf end={branch} />
              {shown !== undefined && shown.state !== "working" && shown.state !== "finished" && (
                <span
                  className={cn(
                    "min-w-0 truncate",
                    isFailedWorking(shown)
                      ? "text-destructive-foreground"
                      : shown.state === "needsYou" && "text-warning-foreground",
                  )}
                >
                  {standWords(shown, now)}
                </span>
              )}
              {threads.length > 1 && <span className="shrink-0">{threads.length} threads</span>}
              {alone !== undefined && <WorksWith thread={alone} project={project} />}
            </>
          }
        />
      )}
      <Fold open={canFold ? isOpen : drafts.length > 0}>
        <div className="ms-4 border-s border-edge ps-1">
          {children.map(draw)}
          {drafts.map((draft) => (
            <PhoneDraftRow key={draft.id} draft={draft} />
          ))}
          {done.length > 0 && (
            <>
              <FoldRow
                name={ofDone(id)}
                title="Settled"
                count={done.length}
                isOpen={showsDone}
                onToggle={() => {
                  setShowsDone(!showsDone);
                }}
              />
              <Fold open={showsDone}>{done.map(draw)}</Fold>
            </>
          )}
        </div>
      </Fold>
    </>
  );
}
