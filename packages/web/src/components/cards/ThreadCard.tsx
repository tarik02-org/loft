import { useCardOfThread } from "@loft/client/finding/threadCard";
import { useProjectChanges } from "@loft/client/finding/projectChanges";
import type { Branch } from "@loft/client/projects/threadList";
import { useThreadChanges } from "@loft/client/finding/threadChanges";
import { threadInList } from "@loft/client/projects/indexes";
import { useOfThreads } from "@loft/client/queries/lists";
import { useBranch } from "@loft/client/queries/together";
import type { Project } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import * as Elapsed from "@loft/utils/Elapsed";
import { Button } from "@loft/ui/button";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Columns2Icon } from "lucide-react";

import { CardFrame } from "#/components/cards/CardFrame.tsx";
import type { Unfolding } from "#/components/cards/CardFrame.tsx";
import { AllFacts } from "#/components/cards/Facts.tsx";
import { NextStep } from "#/components/cards/NextStep.tsx";
import { ICONS } from "#/components/projects/menus.ts";
import { useAsk } from "#/components/projects/ProjectDialogs.tsx";
import { Marker } from "#/components/sidebar/marks.tsx";
import { BESIDE_PRESS } from "#/dock/press.ts";

const SAYS = { needsYou: "text-warning-foreground", failed: "text-destructive-foreground" } as const;

interface ThreadCardProps {
  readonly thread: Thread;
  /** Whether it says what the thread is called, as what it is about does not. */
  readonly isTitled: boolean;
  readonly unfolding?: Unfolding | undefined;
  readonly isStill?: boolean;
  /** Something was pressed after which there is nothing more to see here. */
  readonly onDone?: (() => void) | undefined;
}

/** What one would want to know of a thread, and do about it, without going there. */
export function ThreadCard({ thread, isTitled, unfolding, isStill = false, onDone }: ThreadCardProps) {
  const now = useNow();
  const { threadId } = useParams({ strict: false });
  const { state, says, next, mark, worksBelow, awaited, leadsTo, isKnown, project, awake, facts } = useCardOfThread(
    thread,
    {
      now,
      isOpen: thread.id === threadId,
    },
  );
  if (project === undefined) {
    return null;
  }
  /** What cannot be answered here is only told of: all of it is where it leads. */
  const isCut = next._tag === "Asked" && next.answerable === undefined;
  const saying = says !== undefined && (
    <p
      className={cn("flex gap-1.5 text-muted-foreground", (state === "needsYou" || state === "failed") && SAYS[state])}
    >
      <span className="flex h-[1lh] items-center">
        <Marker mark={mark} awaited={awaited} worksBelow={worksBelow} />
      </span>
      <span className={cn("min-w-0 wrap-anywhere", isCut && "line-clamp-4")}>{says}</span>
    </p>
  );
  return (
    <AllFacts project={project} thread={thread} awake={awake} own={facts}>
      {(groups) => (
        <CardFrame
          // What is pressed moves as an answer comes that takes less room than was kept for it.
          state={
            next._tag === "Asked"
              ? next.request.id
              : next._tag === "Works"
                ? `Works ${next.steps !== undefined}`
                : `${next._tag} ${isKnown}`
          }
          counts={state}
          groups={groups}
          unfolding={unfolding}
          head={
            isTitled ? (
              <p className="text-sm leading-snug font-medium wrap-anywhere">{thread.title}</p>
            ) : says !== undefined ? (
              saying
            ) : (
              <p className="text-muted-foreground">Last at work {Elapsed.ago(thread.updatedAt, now)}</p>
            )
          }
          tools={!isStill && <Tools thread={thread} project={project} onDone={onDone} />}
        >
          <div className="px-3">
            {isTitled && saying}
            <NextStep
              next={next}
              threadId={thread.id}
              leadsTo={leadsTo}
              isKnown={isKnown}
              isStill={isStill}
              onDone={onDone}
            />
          </div>
        </CardFrame>
      )}
    </AllFacts>
  );
}

interface ToolsProps {
  readonly thread: Thread;
  readonly project: Project;
  readonly onDone: (() => void) | undefined;
}

function Tools({ thread, project, onDone }: ToolsProps) {
  const { threadId, projectId } = useParams({ strict: false });
  const navigate = useNavigate();
  /** Whether it is of the project whose tabs are open, but not the one that the person is in. */
  const canBeBeside = useOfThreads((all) => {
    const at = threadInList(all, threadId)?.projectId ?? projectId;
    return at === thread.projectId && threadId !== thread.id;
  });
  const branch = useBranch(project.id, useNow());
  /** Whether the project is spoken of by this one alone. */
  const isOnly = branch?.threads.every(({ id }) => id === thread.id) !== false;
  return (
    <>
      {canBeBeside && (
        <Button
          {...BESIDE_PRESS}
          size="icon-xs"
          variant="ghost-muted"
          aria-label="Open beside"
          title="Open beside"
          onClick={() => {
            void navigate({ to: "/threads/$threadId", params: { threadId: thread.id }, search: {} });
            onDone?.();
          }}
        >
          <Columns2Icon />
        </Button>
      )}
      {thread.parent === null &&
        (isOnly ? (
          <OutOfTheWay project={project} branch={branch} onDone={onDone} />
        ) : (
          <Settling thread={thread} branch={branch} onDone={onDone} />
        ))}
    </>
  );
}

/** For a thread that its project speaks for itself with: what is done to the project. */
function OutOfTheWay({
  project,
  branch,
  onDone,
}: Pick<ToolsProps, "project" | "onDone"> & { readonly branch: Branch | undefined }) {
  const ask = useAsk();
  const isSettled = branch?.isSettled === true;
  const because = branch?.settledBecause;
  const { settle } = useProjectChanges({ project, isSettled, branch });
  const SettleIcon = ICONS[settle.sign];
  return (
    <>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label="Snooze"
        title="Snooze"
        onClick={() => {
          onDone?.();
          ask({ kind: "snooze", projects: [project] });
        }}
      >
        <ICONS.snooze />
      </Button>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={settle.label}
        title={
          !isSettled
            ? "Settle: you're done for now"
            : because === undefined
              ? settle.label
              : `${settle.label} (${because})`
        }
        onClick={() => {
          onDone?.();
          settle.onSelect();
        }}
      >
        <SettleIcon />
      </Button>
    </>
  );
}

function Settling({ thread, branch, onDone }: Pick<ToolsProps, "thread" | "onDone"> & { readonly branch: Branch }) {
  const { settle } = useThreadChanges()(thread, branch);
  const Icon = ICONS[settle.sign];
  return (
    <Button
      size="icon-xs"
      variant="ghost-muted"
      aria-label={settle.label}
      title={settle.label}
      onClick={() => {
        onDone?.();
        settle.onSelect();
      }}
    >
      <Icon />
    </Button>
  );
}
