import { unheard } from "@loft/utils/answering";
import { useDraftHere, useDraftRow } from "#/components/sidebar/DraftRows.tsx";
import type { BegunThread } from "@loft/client/drafts/threadDrafts";
import { useThreadDrafts } from "@loft/client/drafts/useThreadDrafts";
import { useThreadChanges } from "@loft/client/finding/threadChanges";
import { standOfThread } from "@loft/client/projects/listed";
import { isPressing } from "@loft/client/projects/standing";
import type { Branch } from "@loft/client/projects/threadList";
import type { ProjectId } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import { useCarriedRow } from "@loft/ui/dragging";
import type { CarryRow } from "@loft/ui/dragging";
import { ContextMenu } from "@loft/ui/ContextMenu";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { Button } from "@loft/ui/button";
import { cn } from "@loft/ui/utils";
import * as Elapsed from "@loft/utils/Elapsed";
import { useNavigate } from "@tanstack/react-router";
import { useOpenProjectSettings } from "#/components/frame/SettingsLink.tsx";
import { SettingsIcon, SquarePenIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import { ICONS, useThreadMenu } from "#/components/projects/menus.ts";
import { EndingWords } from "#/components/sidebar/EndingWords.tsx";
import { Sign } from "#/components/sidebar/marks.tsx";

const ROW =
  "flex min-h-8 w-full cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-2 py-1 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-accent aria-[current=page]:bg-chosen max-md:min-h-11 max-md:text-base";

interface PlainRowProps {
  readonly sign: ReactNode;
  readonly name: string;
  readonly detail?: string;
  readonly isHere?: boolean;
  readonly isOpen?: boolean;
  readonly onPress: () => void;
}
const PlainRow = ({ sign, name, detail, isHere = false, isOpen, onPress }: PlainRowProps) => (
  <button
    type="button"
    aria-current={isHere ? "page" : undefined}
    aria-expanded={isOpen}
    className={ROW}
    onClick={onPress}
  >
    <span className="flex w-4 shrink-0 justify-center text-muted-foreground">{sign}</span>
    <span className="min-w-0 flex-1 truncate">{name}</span>
    {detail !== undefined && <span className="shrink-0 text-xs text-faint-foreground">{detail}</span>}
  </button>
);

interface ThreadRowProps extends Pick<ProjectThreadsProps, "branch" | "now" | "carry"> {
  readonly thread: Thread;
  readonly isHere: boolean;
  readonly onPress: () => void;
}

function ThreadRow({ branch, thread, now, isHere, onPress, carry }: ThreadRowProps) {
  const carried = useCarriedRow(carry?.(thread));
  const entries = useThreadMenu(thread);
  const { settle } = useThreadChanges()(thread, branch);
  const stand = standOfThread(branch, thread, { threadId: isHere ? thread.id : undefined });
  const { settledBecause, isTold = false, ending } = branch.ends[thread.id] ?? {};
  const Icon = ICONS[settle.sign];
  return (
    <ContextMenu entries={entries} render={<div className="group/row relative" />}>
      <button {...carried} type="button" aria-current={isHere ? "page" : undefined} className={ROW} onClick={onPress}>
        <span className="flex w-4 shrink-0 justify-center">
          <Sign stand={stand} />
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate", isPressing(stand) && "font-medium")}>{thread.title}</span>
          {(settledBecause !== undefined || (isTold && ending !== undefined)) && (
            <span className="block truncate text-xs text-faint-foreground">
              {settledBecause ?? (ending !== undefined && <EndingWords ending={ending} />)}
            </span>
          )}
        </span>
        <span className="shrink-0 text-xs text-faint-foreground tabular-nums pointer-fine:group-focus-within/row:opacity-0 pointer-fine:group-hover/row:opacity-0">
          {Elapsed.since(thread.updatedAt, now)}
        </span>
      </button>
      <span className="absolute inset-y-0 end-1 flex items-center opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 pointer-coarse:hidden">
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={`${settle.label} ${thread.title}`}
          title={settle.label}
          onClick={settle.onSelect}
        >
          <Icon />
        </Button>
      </span>
    </ContextMenu>
  );
}

interface DraftRowProps {
  readonly draft: BegunThread;
  readonly projectId: ProjectId;
  readonly onPress: () => void;
}

function DraftRow({ draft, projectId, onPress }: DraftRowProps) {
  const { title, isHere, entries } = useDraftRow(draft, projectId);
  return (
    <ContextMenu entries={entries} render={<div />}>
      <PlainRow sign={null} name={title} detail="Draft" isHere={isHere} onPress={onPress} />
    </ContextMenu>
  );
}

/** Whether there is more in it than the thread that is open. */
export const useHasThreads = (branch: Branch | undefined): boolean => {
  const drafts = useDraftsBeside(branch?.project.id);
  return branch !== undefined && (branch.isProject || branch.project.isNamed || drafts.length > 0);
};
const useDraftsBeside = (id: ProjectId | undefined) =>
  useThreadDrafts(({ at, isBeside }) => isBeside && at === id, useDraftHere());

interface ProjectThreadsProps {
  readonly branch: Branch;
  readonly now: number;
  /** The one that the person is in. */
  readonly at: string | undefined;
  /** Whether going to one takes the place of where the person is in the history. */
  readonly replaces?: boolean;
  readonly carry?: ((thread: Thread) => CarryRow) | undefined;
  readonly onDone: () => void;
}

/** All threads of a project, also those without a tab and those that are settled, and the way to a new one. */
export function ProjectThreads({ branch, now, at, replaces = false, carry, onDone }: ProjectThreadsProps) {
  const { project, threads, settled } = branch;
  const navigate = useNavigate();
  const openProject = useOpenProjectSettings();
  const drafts = useDraftsBeside(project.id);
  const [showsSettled, setShowsSettled] = useState(settled.some(({ id }) => id === at));
  // In the order that they had as it was opened: nothing moves under a pointer.
  const [order] = useState(() => {
    const pressing = threads.filter((thread) => isPressing(standOfThread(branch, thread, {})));
    const others = threads.filter((thread) => !pressing.includes(thread));
    return [...pressing, ...others.toSorted((one, other) => other.updatedAt - one.updatedAt)].map(({ id }) => id);
  });
  const draw = (thread: Thread) => (
    <ThreadRow
      key={thread.id}
      branch={branch}
      thread={thread}
      carry={carry}
      now={now}
      isHere={thread.id === at}
      onPress={() => {
        onDone();
        void navigate({ to: "/threads/$threadId", params: { threadId: thread.id }, replace: replaces });
      }}
    />
  );
  const write = (draft: string | true) => () => {
    onDone();
    void navigate({
      to: "/projects/$projectId",
      params: { projectId: project.id },
      search: { draft },
      replace: replaces,
    });
  };
  return (
    <nav aria-label={`Threads of ${project.name}`} className="flex flex-col gap-px">
      <PlainRow
        sign={<SettingsIcon aria-hidden className="size-4" />}
        name="Project settings"
        onPress={() => {
          onDone();
          unheard(openProject(project.id));
        }}
      />
      <PlainRow sign={<SquarePenIcon aria-hidden className="size-4" />} name="New thread" onPress={write(true)} />
      {drafts.map((draft) => (
        <DraftRow key={draft.id} draft={draft} projectId={project.id} onPress={write(draft.id)} />
      ))}
      {threads.toSorted((one, other) => order.indexOf(one.id) - order.indexOf(other.id)).map(draw)}
      {settled.length > 0 && (
        <>
          <PlainRow
            sign={<FoldChevron isOpen={showsSettled} className="size-3" />}
            name={`${settled.length} settled`}
            isOpen={showsSettled}
            onPress={() => {
              setShowsSettled(!showsSettled);
            }}
          />
          <Fold open={showsSettled}>{settled.map(draw)}</Fold>
        </>
      )}
    </nav>
  );
}
