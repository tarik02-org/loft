import { useCardOfProject, useCardOfThread } from "@loft/client/finding/threadCard";
import type { Next } from "@loft/client/finding/threadCard";
import { stateOf } from "@loft/client/projects/markWords";
import type { Mark } from "@loft/client/projects/threadList";
import type { Project } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import * as Elapsed from "@loft/utils/Elapsed";
import { Button } from "@loft/ui/button";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { CardFrame } from "#/components/cards/CardFrame.tsx";
import type { Unfolding } from "#/components/cards/CardFrame.tsx";
import { AllFacts } from "#/components/cards/Facts.tsx";
import { Said } from "#/components/cards/Said.tsx";
import { ICONS } from "#/components/projects/menus.ts";
import { Marker } from "#/components/sidebar/marks.tsx";

interface ProjectCardProps {
  readonly project: Project;
  readonly isTitled: boolean;
  readonly unfolding?: Unfolding | undefined;
  readonly isStill?: boolean;
  readonly onDone?: (() => void) | undefined;
}

interface Placed {
  readonly thread: Thread;
  readonly mark: Mark | undefined;
  readonly worksBelow: boolean;
  readonly awaited: ReadonlyArray<WaitsFor>;
}

/** What was last there or needs the person, where it works, and what is left lying in it. */
export function ProjectCard({ project, isTitled, unfolding, isStill = false, onDone }: ProjectCardProps) {
  const navigate = useNavigate();
  const { lead, busy, more, awake, facts } = useCardOfProject(project);
  const leading = lead !== undefined && <Leading {...lead} isStill={isStill} onDone={onDone} />;
  return (
    <AllFacts project={project} thread={undefined} awake={awake} own={facts}>
      {(groups) => (
        <CardFrame
          state={[lead, ...busy].map((one) => one?.thread.id).join(" ")}
          counts="project"
          groups={groups}
          unfolding={unfolding}
          head={
            isTitled ? (
              <p className="text-sm leading-snug font-medium wrap-anywhere">{project.name}</p>
            ) : lead === undefined ? (
              <p className="text-muted-foreground">No threads yet</p>
            ) : (
              <Headline {...lead} isStill={isStill} onDone={onDone} />
            )
          }
          tools={
            !isStill && (
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label="New thread here"
                title="New thread here"
                onClick={() => {
                  onDone?.();
                  void navigate({
                    to: "/projects/$projectId",
                    params: { projectId: project.id },
                    search: { settings: undefined, draft: true },
                  });
                }}
              >
                <ICONS.write />
              </Button>
            )
          }
        >
          {isTitled && lead !== undefined && (
            <div className="px-3">
              <Headline {...lead} isStill={isStill} onDone={onDone} />
            </div>
          )}
          {leading}
          {busy.length > 0 && (
            <div className="mt-1.5 grid gap-1 px-3">
              {busy.map((one) => (
                <Headline key={one.thread.id} {...one} isStill={isStill} onDone={onDone} />
              ))}
              {more > 0 && <p className="ps-5 text-muted-foreground">{more} more</p>}
            </div>
          )}
        </CardFrame>
      )}
    </AllFacts>
  );
}

interface ThreadProps extends Placed {
  readonly isStill: boolean;
  readonly onDone: (() => void) | undefined;
}

const Leads = ({
  thread,
  isStill,
  onDone,
  className,
  children,
}: Pick<ThreadProps, "thread" | "isStill" | "onDone"> & { readonly className: string; readonly children: ReactNode }) =>
  isStill ? (
    <div className={className}>{children}</div>
  ) : (
    <Link
      to="/threads/$threadId"
      params={{ threadId: thread.id }}
      search={{}}
      onClick={onDone}
      className={cn(
        "-mx-1.5 rounded-(--control-radius) px-1.5 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        className,
      )}
    >
      {children}
    </Link>
  );

/** A thread in one line, with how it is or when something last happened in it. */
function Headline({ thread, mark, worksBelow, awaited, isStill, onDone }: ThreadProps) {
  const now = useNow();
  const state =
    mark === undefined ? undefined : stateOf(mark === "failed" && worksBelow ? "failedRunning" : mark, awaited);
  return (
    <Leads
      thread={thread}
      isStill={isStill}
      onDone={onDone}
      className="flex h-6 min-w-0 items-center gap-2 pointer-coarse:h-10"
    >
      {mark !== undefined && <Marker mark={mark} awaited={awaited} worksBelow={worksBelow} />}
      <span className="min-w-0 truncate font-medium">{thread.title}</span>
      <span
        className={cn(
          "ms-auto max-w-2/5 shrink-0 truncate text-xs text-faint-foreground",
          state?.tone === "warning" && "text-warning-foreground",
          state?.tone === "bad" && "text-destructive-foreground",
        )}
      >
        {state?.tone === "good" || state === undefined ? Elapsed.since(thread.updatedAt, now) : state.says}
      </span>
    </Leads>
  );
}

const textOf = (next: Next, says: string | undefined): string | null | undefined => {
  switch (next._tag) {
    case "Said":
      return next.text;
    case "Failed":
      return next.why;
    case "Works":
      return next.steps?.at(-1)?.label;
    case "Asked":
    case "Typing":
      return says;
  }
};

/** What the leading thread is at: what its agent said last, does now, or asks. */
function Leading({ thread, mark, isStill, onDone }: ThreadProps) {
  const { says, next, isKnown } = useCardOfThread(thread, { now: useNow(), isOpen: false });
  const text = textOf(next, says);
  const lines = next._tag === "Works" ? "line-clamp-1" : "line-clamp-2";
  if (isKnown && (text === null || text === undefined || text === "")) {
    return null;
  }
  return (
    <div className="px-3">
      <Leads
        thread={thread}
        isStill={isStill}
        onDone={onDone}
        className={cn(
          "block text-muted-foreground",
          mark !== undefined && "ps-6.5",
          !isKnown && (next._tag === "Works" ? "min-h-[1lh]" : "min-h-[2lh]"),
        )}
      >
        {typeof text === "string" && (
          <Said text={text} isSentOut={next._tag === "Said" && next.isSentOut} className={lines} />
        )}
      </Leads>
    </div>
  );
}
