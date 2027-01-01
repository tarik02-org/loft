import type { BegunThread } from "@loft/client/drafts/threadDrafts";
import { useFolds } from "@loft/client/finding/folds";
import type { useOutOfTheWay } from "@loft/client/finding/outOfTheWay";
import { ofDone, ofProject, SETTLED, SNOOZED } from "@loft/client/projects/homes";
import { aloneIn, leadOfRow, nameOf, standAmong, standIn } from "@loft/client/projects/listed";
import { isPressing } from "@loft/client/projects/standing";
import type { Stand } from "@loft/client/projects/standing";
import { isAt, isEmpty, isUnfolded } from "@loft/client/projects/threadList";
import type { Branch, Whereabouts } from "@loft/client/projects/threadList";
import { ButtonDot } from "@loft/ui/ButtonDot";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { Button } from "@loft/ui/button";
import { cn } from "@loft/ui/utils";
import { useState } from "react";
import type { ComponentType, ReactNode } from "react";

import { projectWork } from "#/components/frame/SettingsLink.tsx";
import { BranchContent } from "#/components/rows/BranchContent.tsx";
import type { Surface } from "#/components/rows/layout.ts";
import { indented, ROW } from "#/components/sidebar/rowLook.ts";

export interface FoldRowProps {
  readonly name: string;
  readonly title: string;
  readonly count: number;
  readonly level?: number;
  readonly holds?: Stand | undefined;
  readonly isOpen: boolean;
  readonly onToggle: () => void;
}

export interface Navigation {
  readonly surface: Surface;
  readonly now: number;
  readonly at: Whereabouts;
  readonly draftsAt: (id: string) => ReadonlyArray<BegunThread>;
  /** Threads already shown under Needs you on the phone. */
  readonly above?: ReadonlySet<string>;
  readonly Row: ComponentType<BranchRowProps>;
  readonly DraftRow: ComponentType<{ readonly draft: BegunThread; readonly level: number }>;
  readonly FoldRow: ComponentType<FoldRowProps>;
}

interface BranchRowsProps {
  readonly list: Navigation;
  readonly branch: Branch;
  readonly level?: number;
  readonly isApart?: boolean;
  readonly isSnoozed?: boolean;
}

const FAINT = "[--sidebar-muted-foreground:var(--faint-foreground)]";

function useBranchRow({ list, branch, level = 1, isApart = false, isSnoozed = false }: BranchRowsProps) {
  const { surface, at, above, now } = list;
  const mobile = surface === "mobile";
  const { project, children, done } = branch;
  const { id } = project;
  const [folds, setFolds] = useFolds();
  const canFold = children.length + done.length > 0;
  const isOpen = canFold && isUnfolded(folds, project, level);
  const toggle = () => {
    setFolds((current) => ({ ...current, [id]: !isOpen }));
  };

  const title = nameOf(branch);
  const own = standIn(branch, at, now);
  const below = isOpen ? undefined : standAmong(children, at, now);
  const lead = leadOfRow(branch, at);
  const to =
    lead !== undefined
      ? ({ to: "/threads/$threadId", params: { threadId: lead }, ...(mobile ? { search: {} } : {}) } as const)
      : isEmpty(branch)
        ? projectWork(id)
        : ({ to: "/projects/$projectId", params: { projectId: id }, search: {} } as const);
  const fold = canFold && (
    <button
      type="button"
      aria-expanded={isOpen}
      aria-label={`${isOpen ? "Fold" : "Unfold"} ${title}${below?.state === "needsYou" ? ". Something there needs you" : ""}`}
      className={cn(
        "absolute inset-y-0 start-0 flex cursor-pointer rounded-(--control-radius) outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        mobile
          ? "w-9 items-start justify-center pt-3 text-muted-foreground"
          : "w-7 items-center justify-end text-sidebar-muted-foreground hover:text-sidebar-foreground",
      )}
      style={
        mobile ? undefined : { width: `calc(${String(indented(level).paddingInlineStart)} + var(--spacing) * 3.5)` }
      }
      onClick={toggle}
    >
      <span
        className={cn("relative flex items-center justify-center", mobile ? "-mt-1 size-6" : "-me-0.5 size-5 shrink-0")}
      >
        <FoldChevron isOpen={isOpen} className={mobile ? "size-4" : "size-3"} />
        {isPressing(below) && <ButtonDot tone={below?.state === "needsYou" ? "asks" : "new"} />}
      </span>
    </button>
  );
  const content = (
    <>
      {canFold && <span className={mobile ? "w-4.5 shrink-0" : "size-3 shrink-0"} />}
      <BranchContent surface={surface} branch={branch} stand={own} now={now} isApart={isApart} isSnoozed={isSnoozed} />
    </>
  );
  const row = { name: ofProject(id), title, to, fold, isLeaving: branch.ending?._tag === "Leaving", children: content };
  return { branch, at, above, now, row, level, isSnoozed, alone: aloneIn(branch), own, canFold, isOpen, toggle };
}

export type BranchRowProps = ReturnType<typeof useBranchRow> & { readonly children: ReactNode };

/** A project, or a thread that is alone in its own, with all that is below it. */
export function BranchRows(props: BranchRowsProps) {
  const model = useBranchRow(props);
  const { list } = props;
  const { branch, level, canFold, isOpen } = model;
  const { Row, DraftRow, FoldRow, draftsAt, surface, at } = list;
  const { project, children, done } = branch;
  const drafts = draftsAt(project.id);
  const [showsDone, setShowsDone] = useState(false);
  const draw = (one: Branch) => <BranchRows key={one.project.id} branch={one} list={list} level={level + 1} />;

  const settled = done.length > 0 && (
    <>
      <FoldRow
        name={ofDone(project.id)}
        title="Settled"
        count={done.length}
        level={level + 1}
        isOpen={showsDone}
        onToggle={() => {
          setShowsDone(!showsDone);
        }}
      />
      <Fold open={showsDone}>{done.map(draw)}</Fold>
    </>
  );
  const inside = (
    <>
      {children.map(draw)}
      {drafts.map((draft) => (
        <DraftRow key={draft.id} draft={draft} level={level + 1} />
      ))}
      {surface === "mobile"
        ? settled
        : done.length > 0 && (
            <div className={FAINT}>
              {/* The one that is open is not folded away with the others. */}
              {!showsDone && done.filter((one) => isAt(one, at)).map(draw)}
              {settled}
            </div>
          )}
    </>
  );
  return (
    <Row {...model}>
      <Fold open={canFold ? isOpen : drafts.length > 0}>
        {surface === "mobile" ? <div className="ms-4 border-s border-edge ps-1">{inside}</div> : inside}
      </Fold>
    </Row>
  );
}

interface OtherRowsProps {
  readonly list: Navigation;
  readonly snoozed: ReadonlyArray<Branch>;
  readonly settled: ReadonlyArray<Branch>;
  readonly folds: ReturnType<typeof useOutOfTheWay>;
}

/** What nobody has to look at now, each kind behind a row. */
export function OtherRows({ list, snoozed, settled, folds }: OtherRowsProps) {
  const { FoldRow, surface, at, now } = list;
  const { settledOpen, snoozedOpen, toggleSettled, toggleSnoozed, shownSettled, showMore } = folds;
  const mobile = surface === "mobile";
  const Section = mobile ? "div" : "section";
  const rows = shownSettled.map((branch) => <BranchRows key={branch.project.id} branch={branch} list={list} />);
  return (
    <>
      {snoozed.length > 0 && (
        <Section className="mt-3">
          <FoldRow
            name={SNOOZED}
            title="Snoozed"
            count={snoozed.length}
            isOpen={snoozedOpen}
            onToggle={toggleSnoozed}
          />
          <Fold open={snoozedOpen}>
            {snoozed.map((branch) => (
              <BranchRows key={branch.project.id} branch={branch} list={list} isApart isSnoozed />
            ))}
          </Fold>
        </Section>
      )}
      {settled.length > 0 && (
        <Section className="mt-3">
          <FoldRow
            name={SETTLED}
            title="Settled"
            count={settled.length}
            isOpen={settledOpen}
            onToggle={toggleSettled}
            holds={mobile ? undefined : standAmong(settled, { threadId: at.threadId }, now)}
          />
          <Fold open={settledOpen}>
            {mobile ? rows : <div className={FAINT}>{rows}</div>}
            {showMore !== undefined &&
              (mobile ? (
                <Button variant="ghost-muted" className="h-11 w-full" onClick={showMore}>
                  Show more
                </Button>
              ) : (
                <button type="button" className={cn(ROW, "w-full cursor-pointer text-xs")} onClick={showMore}>
                  Show more
                </button>
              ))}
          </Fold>
        </Section>
      )}
    </>
  );
}
