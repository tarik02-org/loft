import { factsOf, saidInBranch } from "@loft/client/projects/branchFacts";
import { leadOfRow, nameOf } from "@loft/client/projects/listed";
import { stateOf } from "@loft/client/projects/markWords";
import { awaitedIn, awaitedOf } from "@loft/client/projects/threadList";
import type { Branch, Mark } from "@loft/client/projects/threadList";
import { useZones } from "@loft/client/queries/lists";
import { useAlong } from "@loft/client/queries/projects";
import { ProjectId } from "@loft/domain/Project";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import { useSeveral } from "@loft/plugin/client/several";
import type { Several } from "@loft/plugin/client/several";
import { useView } from "@loft/plugin/client/view";
import { choiceOf } from "@loft/plugin/kit/ListSelection";
import { Button } from "@loft/ui/button";
import { ContextMenu, MenuButton } from "@loft/ui/ContextMenu";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { ListRow } from "@loft/ui/ListRow";
import { LoadMore, useMostShown } from "@loft/ui/LoadMore";
import { State } from "@loft/ui/notes";
import { SettingsRow } from "@loft/ui/settingsLayout";
import { ShownThing } from "@loft/ui/ShownThing";
import { cn } from "@loft/ui/utils";
import { unheard } from "@loft/utils/answering";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { EllipsisIcon, FolderKanbanIcon } from "lucide-react";
import { createContext, useContext } from "react";
import type { ReactNode } from "react";

import { useOpenProjectSettings } from "#/components/frame/SettingsLink.tsx";
import { useProjectMenu } from "#/components/projects/menus.ts";

const ProjectFolds = Schema.Struct({
  /** Branch IDs whose open state differs from the default (`level < 2`). */
  toggled: Schema.Array(ProjectId),
  /** Branch IDs whose nested `done` list is unfolded. */
  doneOpen: Schema.Array(ProjectId),
  settled: Schema.Boolean,
});
const DEFAULT_FOLDS: typeof ProjectFolds.Type = { toggled: [], doneOpen: [], settled: false };

const toggleIn = (list: ReadonlyArray<ProjectId>, id: ProjectId): ReadonlyArray<ProjectId> =>
  list.includes(id) ? list.filter((one) => one !== id) : [...list, id];

type Branches = ReadonlyArray<Branch>;
type Group = Pick<Branch, "children" | "done">;

const Choosing = createContext<Several<ProjectId> | undefined>(undefined);

interface DoneFold {
  readonly doneOpen: boolean;
  readonly onToggleDone: () => void;
}

interface Folds extends DoneFold {
  readonly open: boolean;
  readonly onToggle: () => void;
}

interface KeptProps {
  readonly id: ProjectId;
  readonly level: number;
  readonly children: (folds: Folds) => ReactNode;
}

const openByDefault = (level: number) => level < 2;

function KeptFolds({ id, level, children }: KeptProps) {
  const [open, setOpen] = useView(`unfolded ${id}`, Schema.Boolean, openByDefault(level));
  const [doneOpen, setDoneOpen] = useView(`done ${id}`, Schema.Boolean, false);

  return children({ open, onToggle: () => setOpen(!open), doneOpen, onToggleDone: () => setDoneOpen(!doneOpen) });
}

const LINE = "border-border/50 not-first:border-t max-md:border-0!";
const BORDER = "border-t border-border/50 max-md:border-0";
const hasInside = ({ children, done }: Branch) => children.length + done.length > 0;

/** Plan the folds and collect selectable rows together, in the order they appear. */
function useRows(now: number, roots: Group, settled?: DoneFold, pageFolds?: (id: ProjectId, level: number) => Folds) {
  const shown = useContext(ShownThing).id;
  const zones = useZones();
  const navigate = useNavigate();
  const openProject = useOpenProjectSettings();
  const isFlat = settled === undefined;
  const visible: Branch[] = [];
  const inSettings = pageFolds === undefined;
  const border = inSettings ? BORDER : undefined;

  // Follow the displayed tree: a project with only one thread may have given its place to its children.
  const path = new Set<Branch>();

  function leads(branch: Branch): boolean {
    if (branch.project.id !== shown && !branch.children.some(leads) && !branch.done.some(leads)) {
      return false;
    }
    path.add(branch);
    return true;
  }

  if (shown !== undefined && settled !== undefined && !roots.children.some(leads)) {
    roots.done.some(leads);
  }

  const hasRows = roots.children.length > 0 || (roots.done.length > 0 && (settled?.doneOpen || path.size > 0));
  const kept = Map.groupBy(useAlong(hasRows), (one) => one.projectId);

  function rows(branches: Branches, level: number): ReactNode {
    const gutter = !isFlat && (level > 0 || branches.some(hasInside));
    return branches.map((branch) => {
      const { project } = branch;
      const foldable = !isFlat && hasInside(branch);

      const row = (folds?: Folds) => {
        const open = folds !== undefined && (folds.open || (project.id !== shown && path.has(branch)));
        const own = open || isFlat;
        const mark = own ? branch.own : branch.mark;
        const facts = factsOf(branch, { zones, kept: kept.get(project.id) ?? [], now, isApart: isFlat });
        const awaited = mark !== "awaits" ? [] : own ? awaitedOf(branch) : awaitedIn([branch]);

        const onOpen = () => {
          if (!branch.isProject && !project.isNamed) {
            const lead = leadOfRow(branch, {});
            if (lead !== undefined) {
              void navigate({ to: "/threads/$threadId", params: { threadId: lead } });
              return;
            }
          }
          unheard(openProject(project.id));
        };
        const state = markState(mark, awaited);

        return (
          <div key={project.id} className={inSettings ? LINE : undefined}>
            <ProjectRow
              branch={branch}
              facts={facts}
              state={state}
              level={level}
              gutter={gutter}
              open={open}
              onToggle={folds?.onToggle}
              onOpen={onOpen}
            />
            {folds !== undefined && (
              <Fold open={open} className={border}>
                {open && group(branch, level + 1, folds)}
              </Fold>
            )}
          </div>
        );
      };

      if (pageFolds !== undefined) {
        visible.push(branch);
        return row(foldable ? pageFolds(project.id, level) : undefined);
      }
      if (!foldable) {
        return row();
      }
      return (
        <KeptFolds key={project.id} id={project.id} level={level}>
          {row}
        </KeptFolds>
      );
    });
  }

  function group({ children, done }: Group, level: number, fold: DoneFold): ReactNode {
    const isTop = !inSettings && level === 0;
    const open = fold.doneOpen || done.some((branch) => path.has(branch));

    return (
      <>
        {rows(children, level)}
        {done.length > 0 && (
          <div className={inSettings ? LINE : isTop && children.length > 0 ? "pt-2" : undefined}>
            <DoneButton level={level} open={open} onToggle={fold.onToggleDone}>
              {done.length} {isTop ? "settled" : "done"}
            </DoneButton>
            <Fold open={open} className={border}>
              {open && rows(done, level)}
            </Fold>
          </div>
        )}
      </>
    );
  }

  const content = settled === undefined ? rows(roots.children, 0) : group(roots, 0, settled);
  return { visible, content };
}

const PROJECTS_PAGE = 50;

export function useProjectRows(
  now: number,
  open: Branches,
  done: Branches,
  found: Branches | undefined,
  filterKey = "",
) {
  const [folds, setFolds] = useView("projects/folds", ProjectFolds, DEFAULT_FOLDS);
  const { most, more } = useMostShown("projects", { of: filterKey, first: PROJECTS_PAGE, step: PROJECTS_PAGE });
  const toggled = new Set(folds.toggled);
  const doneOpen = new Set(folds.doneOpen);
  const settled = {
    doneOpen: folds.settled,
    onToggleDone: () => setFolds({ ...folds, settled: !folds.settled }),
  };
  const shownFound = found === undefined ? undefined : found.slice(0, most(""));
  const remaining = found === undefined ? 0 : found.length - most("");
  const roots = { children: shownFound ?? open, done };

  const { visible, content } = useRows(now, roots, found === undefined ? settled : undefined, (id, level) => ({
    open: toggled.has(id) !== openByDefault(level),
    onToggle: () => setFolds({ ...folds, toggled: toggleIn(folds.toggled, id) }),
    doneOpen: doneOpen.has(id),
    onToggleDone: () => setFolds({ ...folds, doneOpen: toggleIn(folds.doneOpen, id) }),
  }));
  const several = useSeveral(visible.map(({ project }) => project.id));

  return {
    visibleBranches: visible,
    several,
    rows: (
      <Choosing value={several}>
        {content}
        <LoadMore
          remaining={remaining}
          onMore={() => {
            more("");
          }}
        />
      </Choosing>
    ),
  };
}

export function InsideRows({ branch, now }: { readonly branch: Branch; readonly now: number }) {
  const [open, setOpen] = useView(`done ${branch.project.id}`, Schema.Boolean, false);
  return useRows(now, branch, { doneOpen: open, onToggleDone: () => setOpen(!open) }).content;
}

export function FoundRows({ branches, now }: { readonly branches: Branches; readonly now: number }) {
  return useRows(now, { children: branches, done: [] }).content;
}

interface RowProps {
  readonly branch: Branch;
  readonly open: boolean;
  readonly onToggle: (() => void) | undefined;
  readonly onOpen: () => void;
  readonly facts: ReadonlyArray<string>;
  readonly state: ReactNode;
  readonly level: number;
  readonly gutter: boolean;
}

function ProjectRow(row: RowProps) {
  const { branch, facts, state, onOpen, open, onToggle, level, gutter } = row;
  const { project } = branch;
  const entries = useProjectMenu(branch);
  const several = useContext(Choosing);
  const choice = several === undefined ? undefined : choiceOf(several, project.id);
  const gap = onToggle === undefined && gutter;
  const indent = level > 0 && (
    <span aria-hidden className="shrink-0" style={{ width: `calc(var(--spacing) * ${level * 5})` }} />
  );
  const fold = onToggle && (
    <button
      type="button"
      data-fold=""
      aria-expanded={open}
      aria-label={`${open ? "Fold" : "Unfold"} ${project.name}`}
      className={cn(
        "z-1 flex shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
        choice === undefined ? "-me-3 w-8 focus-visible:ring-inset sm:-me-4" : "-me-2 mt-1.5 size-7 self-start md:mt-1",
      )}
      onClick={onToggle}
    >
      <FoldChevron isOpen={open} className="size-3.5" />
    </button>
  );

  if (choice !== undefined) {
    const name = nameOf(branch);

    return (
      <ContextMenu entries={entries} onHold={choice.onHold} render={<div />}>
        <ListRow
          id={project.id}
          lead={
            <>
              {indent}
              {fold}
              {gap && <span aria-hidden className="-me-2 w-7 shrink-0" />}
            </>
          }
          mark={<FolderKanbanIcon aria-hidden className="size-4" />}
          title={name}
          isQuiet={branch.isSettled}
          end={
            <>
              {state !== undefined && <span className="max-md:hidden">{state}</span>}
              {facts.at(-1)}
            </>
          }
          detail={facts.slice(0, -1).join(" · ")}
          note={state === undefined ? undefined : <span className="md:hidden">{state}</span>}
          choice={{ ...choice, name }}
          onOpen={onOpen}
          onKeyDown={(event) => {
            if (onToggle !== undefined && event.key === (open ? "ArrowLeft" : "ArrowRight")) {
              event.preventDefault();
              onToggle();
            }
          }}
          controls={
            <MenuButton
              entries={entries()}
              render={<Button size="icon-xs" variant="ghost-muted" aria-label={`More for ${name}`} />}
            >
              <EllipsisIcon />
            </MenuButton>
          }
        />
      </ContextMenu>
    );
  }

  return (
    <ContextMenu
      entries={entries}
      render={
        <div className="relative flex hover:bg-accent/40 [&_[data-setting]]:static! [&_[data-setting]]:bg-transparent!" />
      }
    >
      {indent}
      {fold}
      <div className={cn("min-w-0 flex-1", gap && "ps-5 sm:ps-4")}>
        <SettingsRow
          id={project.id}
          title={nameOf(branch)}
          description={facts.join(" · ")}
          says={saidInBranch(branch)}
          state={state}
          onOpen={onOpen}
        />
      </div>
    </ContextMenu>
  );
}

export function markState(mark: Mark | undefined, awaited: ReadonlyArray<WaitsFor>) {
  if (mark === undefined) {
    return undefined;
  }

  const { tone, says } = stateOf(mark, awaited);
  return <State tone={tone}>{says}</State>;
}

interface DoneButtonProps {
  readonly level?: number;
  readonly open: boolean;
  readonly children: ReactNode;
  readonly onToggle: () => void;
}

/** What is out of the way in a list, in one row. */
export const DoneButton = ({ level = 0, open, children, onToggle }: DoneButtonProps) => (
  <button
    type="button"
    aria-expanded={open}
    className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-xl pe-3 text-start text-xs text-muted-foreground outline-none hover:text-foreground max-md:min-h-11 max-md:text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    style={{ paddingInlineStart: `calc(var(--spacing) * ${level * 5 + 2.25})` }}
    onClick={onToggle}
  >
    <FoldChevron isOpen={open} className="size-3.5 shrink-0" />
    {children}
  </button>
);
