import { factsOf } from "@loft/client/projects/branchFacts";
import { awaitedIn, awaitedOf, everyBranch } from "@loft/client/projects/threadList";
import type { Branch } from "@loft/client/projects/threadList";
import { useZones } from "@loft/client/queries/lists";
import { useAlong } from "@loft/client/queries/projects";
import type { ProjectId } from "@loft/domain/Project";
import { chooseOnClick, RowCheckbox } from "@loft/plugin/kit/ListSelection";
import type { RowChoice } from "@loft/plugin/kit/ListSelection";
import { Button } from "@loft/ui/button";
import { ContextMenu, MenuButton } from "@loft/ui/ContextMenu";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { ShownMark, ShownThing } from "@loft/ui/ShownThing";
import { STEP } from "@loft/ui/stepAlong";
import { cn } from "@loft/ui/utils";
import { unheard } from "@loft/utils/answering";
import { EllipsisIcon, FolderKanbanIcon } from "lucide-react";
import { useContext } from "react";

import { useOpenProjectSettings } from "#/components/frame/SettingsLink.tsx";
import { useProjectMenu } from "#/components/projects/menus.ts";
import { DoneButton, MarkState } from "#/components/projects/ProjectTree.tsx";

export interface TreeFold {
  readonly isOpen: (branch: Branch, level: number) => boolean;
  readonly onToggle: (id: ProjectId) => void;
  readonly isDoneOpen: (branch: Branch) => boolean;
  readonly onToggleDone: (id: ProjectId) => void;
}

/** Branches currently visible in top-to-bottom DOM order, respecting folded parents and folded done groups. */
export function visibleBranchesIn(
  branches: ReadonlyArray<Branch>,
  fold: TreeFold,
  shownId: string | undefined,
  level = 0,
): ReadonlyArray<Branch> {
  const result: Array<Branch> = [];
  for (const branch of branches) {
    result.push(branch);
    const inside = [...branch.children, ...branch.done];
    const leads = everyBranch(inside).some((one) => one.project.id === shownId);
    const open = inside.length > 0 && (fold.isOpen(branch, level) || leads);
    if (!open) {
      continue;
    }
    result.push(...visibleBranchesIn(branch.children, fold, shownId, level + 1));
    if (branch.done.length > 0 && (fold.isDoneOpen(branch) || branch.done.some((one) => one.project.id === shownId))) {
      result.push(...visibleBranchesIn(branch.done, fold, shownId, level + 1));
    }
  }
  return result;
}

interface TreeProps {
  readonly branches: ReadonlyArray<Branch>;
  readonly now: number;
  readonly level?: number;
  /** Each by itself, with what it is inside of: as a search finds them. */
  readonly isFlat?: boolean;
  readonly fold: TreeFold;
  readonly choiceOf: (id: ProjectId) => RowChoice;
}

/** Projects as compact scannable rows, with nested subprojects indented below their parent. */
export const ProjectRows = ({ branches, now, level = 0, isFlat = false, fold, choiceOf }: TreeProps) =>
  branches.map((branch) => (
    <TreeRow
      key={branch.project.id}
      branch={branch}
      now={now}
      level={level}
      isFlat={isFlat}
      fold={fold}
      choice={choiceOf(branch.project.id)}
      choiceOf={choiceOf}
      // Names stand under each other, also where only some can be unfolded.
      hasGutter={!isFlat && (level > 0 || branches.some(({ children, done }) => children.length + done.length > 0))}
    />
  ));

interface TreeRowProps {
  readonly branch: Branch;
  readonly now: number;
  readonly level: number;
  readonly isFlat: boolean;
  readonly hasGutter: boolean;
  readonly fold: TreeFold;
  readonly choice: RowChoice;
  readonly choiceOf: (id: ProjectId) => RowChoice;
}

function TreeRow({ branch, now, level, isFlat, hasGutter, fold, choice, choiceOf }: TreeRowProps) {
  const { project, children, done, mark, own, isSettled } = branch;
  const kept = useAlong();
  const zones = useZones();
  const openProject = useOpenProjectSettings();
  const entries = useProjectMenu(branch);
  const shown = useContext(ShownThing);
  const inside = isFlat ? [] : [...children, ...done];
  // Whoever came to see one sees it.
  const leads = everyBranch(inside).some((one) => one.project.id === shown.id);
  const open = inside.length > 0 && (fold.isOpen(branch, level) || leads);
  const doneOpen = fold.isDoneOpen(branch) || done.some((one) => one.project.id === shown.id);
  const facts = factsOf(branch, { zones, kept, now, isApart: isFlat });
  // Time is shown at the right edge of line 1; remaining facts sit on line 2.
  const meta = facts.slice(0, -1).join(" · ");
  const elapsed = facts.at(-1);
  const stateMark = open || isFlat ? own : mark;
  const stateAwaited = open || isFlat ? awaitedOf(branch) : awaitedIn([branch]);
  const { isChosen, isChoosing } = choice;
  return (
    <div>
      <ContextMenu
        entries={entries}
        onHold={choice.onHold}
        render={
          <div
            data-setting={project.id}
            data-chosen={isChosen ? "" : undefined}
            className="group/row relative flex items-center gap-1 rounded-(--control-radius) select-none md:hover:bg-accent/60 data-chosen:bg-chosen"
          />
        }
      >
        <ShownMark id={project.id} />
        {level > 0 && (
          <span aria-hidden className="shrink-0" style={{ width: `calc(var(--spacing) * ${level * 5})` }} />
        )}
        {inside.length > 0 ? (
          <button
            type="button"
            data-fold=""
            aria-expanded={open}
            aria-label={`${open ? "Fold" : "Unfold"} ${project.name}`}
            className="z-1 -me-1 mt-1.5 flex size-7 shrink-0 cursor-pointer items-center justify-center self-start rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:mt-1"
            onClick={() => {
              fold.onToggle(project.id);
            }}
          >
            <FoldChevron isOpen={open} className="size-3.5" />
          </button>
        ) : (
          hasGutter && <span aria-hidden className="-me-1 w-7 shrink-0" />
        )}
        <div className="relative flex min-w-0 flex-1 items-center">
          <button
            {...STEP}
            type="button"
            data-row=""
            aria-pressed={isChoosing ? isChosen : undefined}
            className={cn(
              "flex min-w-0 flex-1 cursor-pointer gap-2.5 rounded-(--control-radius) px-2 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-accent md:py-1.5",
              meta !== "" && "min-h-14 md:min-h-12",
            )}
            onClick={(event) => {
              if (isChoosing || event.shiftKey || event.metaKey || event.ctrlKey) {
                chooseOnClick(choice, event);
              } else {
                unheard(openProject(project.id));
              }
            }}
            onKeyDown={(event) => {
              if (event.key === " ") {
                event.preventDefault();
                choice.onTurn();
              } else if (inside.length > 0 && event.key === "ArrowRight" && !open) {
                event.preventDefault();
                fold.onToggle(project.id);
              } else if (inside.length > 0 && event.key === "ArrowLeft" && open) {
                event.preventDefault();
                fold.onToggle(project.id);
              }
            }}
          >
            <span
              className={cn(
                "flex h-6 w-4.5 shrink-0 items-center justify-center text-icon-muted md:h-5",
                isChoosing
                  ? "invisible"
                  : "pointer-fine:group-hover/row:invisible group-has-[[role=checkbox]:focus-visible]/row:invisible",
              )}
            >
              <FolderKanbanIcon aria-hidden className="size-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-x-2 leading-6 max-md:text-base md:leading-5">
                <span className={cn("min-w-0 flex-1 truncate", !isSettled ? "font-medium" : "text-muted-foreground")}>
                  {project.name}
                </span>
                {stateMark !== undefined && (
                  <span className="flex max-md:order-last max-md:basis-full max-md:[&>span]:whitespace-normal">
                    <MarkState mark={stateMark} awaited={stateAwaited} />
                  </span>
                )}
                <span className="shrink-0 text-faint-foreground tabular-nums max-md:text-sm md:text-xs">{elapsed}</span>
              </span>
              {meta !== "" && (
                <span className="block truncate text-faint-foreground max-md:text-sm md:text-xs">{meta}</span>
              )}
            </span>
          </button>
          <RowCheckbox name={project.name} choice={choice} />
        </div>
        <MenuButton
          entries={entries()}
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              className="me-1 shrink-0"
              aria-label={`More for ${project.name}`}
            />
          }
        >
          <EllipsisIcon />
        </MenuButton>
      </ContextMenu>
      <Fold open={open}>
        <ProjectRows branches={children} now={now} level={level + 1} fold={fold} choiceOf={choiceOf} />
        {done.length > 0 && (
          <div>
            <DoneButton
              level={level + 1}
              open={doneOpen}
              onToggle={() => {
                fold.onToggleDone(project.id);
              }}
            >
              {done.length} done
            </DoneButton>
            <Fold open={doneOpen}>
              <ProjectRows branches={done} now={now} level={level + 1} fold={fold} choiceOf={choiceOf} />
            </Fold>
          </div>
        )}
      </Fold>
    </div>
  );
}
