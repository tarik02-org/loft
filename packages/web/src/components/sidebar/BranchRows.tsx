import { useThreadDraft } from "@loft/client/drafts/useThreadDrafts";
import type { BegunThread } from "@loft/client/drafts/threadDrafts";
import { useFoldOf } from "@loft/client/finding/folds";
import { useBringSettledThreads, useSettledPage } from "@loft/client/finding/outOfTheWay";
import type { useOutOfTheWay } from "@loft/client/finding/outOfTheWay";
import { ofDone, ofProject, SETTLED, SNOOZED } from "@loft/client/projects/homes";
import { aloneIn, leadOfRow, nameOf, standAmong, standIn } from "@loft/client/projects/listed";
import { isPressing } from "@loft/client/projects/standing";
import type { Stand } from "@loft/client/projects/standing";
import { defaultUnfolded, isAt, isEmpty } from "@loft/client/projects/threadList";
import type { Branch, Whereabouts } from "@loft/client/projects/threadList";
import type { ProjectId } from "@loft/domain/Project";
import type { ZoneId } from "@loft/domain/Zone";
import { ButtonDot } from "@loft/ui/ButtonDot";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { Button, buttonVariants } from "@loft/ui/button";
import { cn } from "@loft/ui/utils";
import { Link } from "@tanstack/react-router";
import { memo, useState } from "react";
import type { ComponentType, ReactNode } from "react";

import { projectWork } from "#/components/frame/SettingsLink.tsx";
import { BranchContent } from "#/components/rows/BranchContent.tsx";
import type { Surface } from "#/components/rows/layout.ts";
import { indented } from "#/components/sidebar/rowLook.ts";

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
  readonly activeAncestors: ReadonlySet<ProjectId>;
  readonly shownZone: ZoneId | undefined;
  readonly draftsAt: (id: string) => ReadonlyArray<string>;
  /** Threads already shown under Needs you on the phone. */
  readonly above?: ReadonlySet<string>;
  readonly Row: ComponentType<BranchRowProps>;
  readonly DraftRow: ComponentType<{ readonly draft: BegunThread; readonly level: number }>;
  readonly FoldRow: ComponentType<FoldRowProps>;
}

interface DraftAtProps {
  readonly list: Navigation;
  readonly id: string;
  readonly level?: number;
}

export function DraftAt({ list: { DraftRow }, id, level = 1 }: DraftAtProps) {
  const draft = useThreadDraft(id);
  return draft === undefined ? null : <DraftRow draft={draft} level={level} />;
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
  const { surface, at, activeAncestors, above, now } = list;
  const mobile = surface === "mobile";
  const { project, children, done } = branch;
  const { id } = project;
  const [foldChoice, setFold] = useFoldOf(id);
  const canFold = children.length + done.length > 0;
  const isAncestorOfActive = activeAncestors.has(id);
  const isOpen = canFold && (foldChoice ?? defaultUnfolded(branch, level, activeAncestors));
  const toggle = () => {
    setFold(!isOpen);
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
  return {
    branch,
    at,
    isAncestorOfActive,
    above,
    now,
    row,
    level,
    isSnoozed,
    alone: aloneIn(branch),
    own,
    canFold,
    isOpen,
    toggle,
  };
}

export type BranchRowProps = ReturnType<typeof useBranchRow> & { readonly children: ReactNode };

interface SettledFooterProps {
  readonly surface: Surface;
  readonly level: number;
  readonly loadMore: (() => void) | undefined;
  readonly parentId?: ProjectId | undefined;
  readonly shownZone: ZoneId | undefined;
}

function SettledFooter({ surface, level, loadMore, parentId, shownZone }: SettledFooterProps) {
  const search = {
    status: "settled" as const,
    ...(parentId === undefined ? {} : { parent: parentId }),
    ...(shownZone === undefined ? {} : { zone: shownZone }),
  };

  if (surface === "mobile") {
    return (
      <div className="flex items-center gap-1 pt-0.5">
        {loadMore !== undefined && (
          <Button variant="ghost-muted" className="h-11 flex-1" onClick={loadMore}>
            Load more
          </Button>
        )}
        <Link
          to="/projects"
          search={search}
          className={cn(
            buttonVariants({ variant: "ghost-muted" }),
            "h-11",
            loadMore !== undefined ? "shrink-0 px-3" : "w-full",
          )}
        >
          View all
        </Link>
      </div>
    );
  }

  const control =
    "cursor-pointer rounded-(--control-radius) px-1.5 py-1 text-xs text-sidebar-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <div className="flex items-center gap-1 py-0.5 pe-2" style={indented(level)}>
      {loadMore !== undefined && (
        <button type="button" className={control} onClick={loadMore}>
          Load more
        </button>
      )}
      <Link to="/projects" search={search} className={cn(control, loadMore !== undefined && "ms-auto")}>
        View all
      </Link>
    </div>
  );
}

interface NestedSettledProps {
  readonly parentId: ProjectId;
  readonly done: ReadonlyArray<Branch>;
  readonly list: Navigation;
  readonly level: number;
}

/** Mounted only while a Settled list is expanded so collapsed groups hold zero thread subscriptions. */
function BringSettled({ branches }: { readonly branches: ReadonlyArray<Branch> }) {
  useBringSettledThreads(branches);
  return null;
}

/** Lazy, paginated settled children inside a project. Renders zero rows while collapsed. */
function NestedSettled({ parentId, done, list, level }: NestedSettledProps) {
  const { FoldRow, surface, at, activeAncestors, shownZone } = list;
  const [showsDone, setShowsDone] = useState(false);
  const { shown, loadMore, reset } = useSettledPage(done, showsDone);

  const toggle = () => {
    const next = !showsDone;
    setShowsDone(next);
    if (!next) {
      reset();
    }
  };

  const draw = (one: Branch) => <BranchRows key={one.project.id} branch={one} list={list} level={level} />;

  const fold = (
    <>
      <FoldRow
        name={ofDone(parentId)}
        title="Settled"
        count={done.length}
        level={level}
        isOpen={showsDone}
        onToggle={toggle}
      />
      <Fold open={showsDone}>
        {showsDone && (
          <>
            <BringSettled branches={shown} />
            {shown.map(draw)}
            <SettledFooter
              surface={surface}
              level={level}
              loadMore={loadMore}
              parentId={parentId}
              shownZone={shownZone}
            />
          </>
        )}
      </Fold>
    </>
  );

  if (surface === "mobile") {
    return fold;
  }

  const activeOutside = done.filter(
    (one) => (isAt(one, at) || activeAncestors.has(one.project.id)) && (!showsDone || !shown.includes(one)),
  );

  return (
    <div className={FAINT}>
      {/* The one that is open stays visible even when collapsed or beyond the currently loaded page. */}
      {activeOutside.map(draw)}
      {fold}
    </div>
  );
}

/** A project, or a thread that is alone in its own, with all that is below it. */
export const BranchRows = memo(function BranchRows(props: BranchRowsProps) {
  const model = useBranchRow(props);
  const { list } = props;
  const { branch, level, canFold, isOpen } = model;
  const { Row, draftsAt, surface } = list;
  const { project, children, done } = branch;
  const drafts = draftsAt(project.id);
  const showInside = canFold ? isOpen : drafts.length > 0;

  const inside = showInside ? (
    <>
      {children.map((one) => (
        <BranchRows key={one.project.id} branch={one} list={list} level={level + 1} />
      ))}
      {drafts.map((id) => (
        <DraftAt key={id} id={id} list={list} level={level + 1} />
      ))}
      {done.length > 0 && <NestedSettled parentId={project.id} done={done} list={list} level={level + 1} />}
    </>
  ) : null;

  return (
    <Row {...model}>
      <Fold open={showInside}>
        {showInside && (surface === "mobile" ? <div className="ms-4 border-s border-edge ps-1">{inside}</div> : inside)}
      </Fold>
    </Row>
  );
});

interface OtherRowsProps {
  readonly list: Navigation;
  readonly snoozed: ReadonlyArray<Branch>;
  readonly settled: ReadonlyArray<Branch>;
  readonly folds: ReturnType<typeof useOutOfTheWay>;
}

/** What nobody has to look at now, each kind behind a row. */
export function OtherRows({ list, snoozed, settled, folds }: OtherRowsProps) {
  const { FoldRow, surface, at, now, shownZone } = list;
  const { settledOpen, snoozedOpen, toggleSettled, toggleSnoozed, shownSettled, showMore } = folds;
  const mobile = surface === "mobile";
  const Section = mobile ? "div" : "section";

  const settledRows = settledOpen
    ? shownSettled.map((branch) => <BranchRows key={branch.project.id} branch={branch} list={list} />)
    : null;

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
            {snoozedOpen &&
              snoozed.map((branch) => (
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
            {settledOpen && (
              <>
                <BringSettled branches={shownSettled} />
                {mobile ? settledRows : <div className={FAINT}>{settledRows}</div>}
                <SettledFooter surface={surface} level={1} loadMore={showMore} shownZone={shownZone} />
              </>
            )}
          </Fold>
        </Section>
      )}
    </>
  );
}
