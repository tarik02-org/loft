import { useZones } from "@loft/client/queries/lists";
import { useAlong } from "@loft/client/queries/projects";
import { useView } from "@loft/plugin/client/view";
import { ContextMenu } from "@loft/ui/ContextMenu";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { ShownThing } from "@loft/ui/ShownThing";
import { State } from "@loft/ui/notes";
import { SettingsRow } from "@loft/ui/settingsLayout";
import { cn } from "@loft/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useContext } from "react";

import { factsOf, saidInBranch } from "@loft/client/projects/branchFacts";
import { stateOf } from "@loft/client/projects/markWords";
import { useProjectMenu } from "#/components/projects/menus.ts";
import { awaitedIn, awaitedOf, everyBranch } from "@loft/client/projects/threadList";
import type { Branch, Mark } from "@loft/client/projects/threadList";
import type { WaitsFor } from "@loft/domain/WaitsFor";

interface MarkStateProps {
  readonly mark: Mark | undefined;
  /** What is waited for, where the mark is that. */
  readonly awaited: ReadonlyArray<WaitsFor>;
}

/** What is most pressing in it, in a word; nothing if all rests. */
export function MarkState({ mark, awaited }: MarkStateProps) {
  if (mark === undefined) {
    return undefined;
  }
  const { tone, says } = stateOf(mark, awaited);
  return <State tone={tone}>{says}</State>;
}

interface TreeProps {
  readonly branches: ReadonlyArray<Branch>;
  readonly now: number;
  readonly level?: number;
  /** Each by itself, with what it is inside of: as a search finds them. */
  readonly isFlat?: boolean;
}

const LINE = "border-border/50 not-first:border-t max-md:border-0!";

/** Projects as rows that lead to their pages, with what is inside of each under it. */
export const ProjectTree = ({ branches, now, level = 0, isFlat = false }: TreeProps) =>
  branches.map((branch) => (
    <TreeRow
      key={branch.project.id}
      branch={branch}
      now={now}
      level={level}
      isFlat={isFlat}
      // Names stand under each other, also where only some can be unfolded.
      hasGutter={!isFlat && (level > 0 || branches.some(({ children, done }) => children.length + done.length > 0))}
    />
  ));

function TreeRow({
  branch,
  now,
  level,
  isFlat,
  hasGutter,
}: {
  readonly branch: Branch;
  readonly now: number;
  readonly level: number;
  readonly isFlat: boolean;
  readonly hasGutter: boolean;
}) {
  const { project, children, done, mark, own } = branch;
  const kept = useAlong();
  const zones = useZones();
  const navigate = useNavigate();
  const entries = useProjectMenu(branch);
  const shown = useContext(ShownThing);
  const inside = isFlat ? [] : [...children, ...done];
  // Whoever came to see one sees it.
  const leads = everyBranch(inside).some((one) => one.project.id === shown.id);
  const [isOpen, setOpen] = useView(`unfolded ${project.id}`, Schema.Boolean, level < 2);
  const [showsDone, setShowsDone] = useView(`done ${project.id}`, Schema.Boolean, false);
  const open = inside.length > 0 && (isOpen || leads);
  const facts = factsOf(branch, { zones, kept, now, isApart: isFlat });
  return (
    <div className={LINE}>
      <ContextMenu
        entries={entries}
        // The whole line is the row, with the room before it and what unfolds it: it is coloured and pressed as one.
        render={
          <div className="relative flex hover:bg-accent/40 [&_[data-setting]]:static! [&_[data-setting]]:bg-transparent!" />
        }
      >
        <span aria-hidden className="shrink-0" style={{ width: `calc(var(--spacing) * ${level * 5})` }} />
        {inside.length > 0 && (
          <button
            type="button"
            aria-expanded={open}
            aria-label={`${open ? "Fold" : "Unfold"} ${project.name}`}
            className="z-1 -me-3 flex w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:-me-4"
            onClick={() => {
              setOpen(!open);
            }}
          >
            <FoldChevron isOpen={open} className="size-3.5" />
          </button>
        )}
        <div className={cn("min-w-0 flex-1", inside.length === 0 && hasGutter && "ps-5 sm:ps-4")}>
          <SettingsRow
            id={project.id}
            title={project.name}
            description={facts.join(" · ")}
            says={saidInBranch(branch)}
            state={
              open || isFlat ? (
                <MarkState mark={own} awaited={awaitedOf(branch)} />
              ) : (
                <MarkState mark={mark} awaited={awaitedIn([branch])} />
              )
            }
            onOpen={() => {
              void navigate({
                to: "/projects/$projectId/about",
                params: { projectId: project.id },
                search: { settings: undefined },
              });
            }}
          />
        </div>
      </ContextMenu>
      <Fold open={open} className="border-t border-border/50 max-md:border-0">
        <ProjectTree branches={children} now={now} level={level + 1} />
        {done.length > 0 && (
          <div className={LINE}>
            <DoneButton
              level={level + 1}
              open={showsDone || done.some((one) => one.project.id === shown.id)}
              onToggle={() => {
                setShowsDone(!showsDone);
              }}
            >
              {done.length} done
            </DoneButton>
            <Fold
              open={showsDone || done.some((one) => one.project.id === shown.id)}
              className="border-t border-border/50 max-md:border-0"
            >
              <ProjectTree branches={done} now={now} level={level + 1} />
            </Fold>
          </div>
        )}
      </Fold>
    </div>
  );
}

interface DoneButtonProps {
  readonly level?: number;
  readonly open: boolean;
  readonly children: React.ReactNode;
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
