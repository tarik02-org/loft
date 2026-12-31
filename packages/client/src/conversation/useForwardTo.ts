import type { Project } from "@loft/domain/Project";
import { fragmentId } from "@loft/domain/Reference";
import type { Reference } from "@loft/domain/Reference";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import { notDone } from "@loft/plugin/client/NotDone";
import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";

import { useModelChoice } from "#/choosing/useModelChoice.ts";
import type { Where } from "#/projects/projectChoices.ts";
import { useProjects, useThreads, useZones } from "#/queries/lists.ts";
import { useForward } from "#/queries/threads.ts";
import { placesForNew, zoneLeft } from "#/timeline/forwarding.ts";

interface Forwarding {
  /** Where it was said. */
  readonly thread: Thread;
  readonly project: Project;
  readonly places: ReadonlyArray<Reference>;
  /** Where to, once that is chosen. */
  readonly where: Where | undefined;
}

/** Hands on what was said in a thread: to another one, or to a new one in a project. */
export function useForwardTo({ thread, project, places, where }: Forwarding) {
  const [threads, projects, zones] = [useThreads(), useProjects(), useZones()];
  // Nobody but its own agent speaks to a subagent.
  const others = threads.filter(({ parent }) => parent === null);
  const forward = useForward();
  const target = where?.kind === "thread" ? threads.find(({ id }) => id === where.id) : undefined;
  const to = projects.find(({ id }) => id === (where?.kind === "project" ? where.id : target?.projectId));
  const { choice } = useModelChoice(to ?? project, (to ?? project).zoneId, undefined);
  const place =
    target !== undefined
      ? { threadId: target.id }
      : where?.kind === "project" && choice !== undefined
        ? { place: { projectId: where.id }, ...choice }
        : undefined;
  return {
    /** What can be chosen, and all that says what one is called. */
    threads: others.filter(({ id }) => id !== thread.id),
    projects: placesForNew(projects, others),
    all: { threads: others, projects },
    /** What a person should know before. */
    left: to === undefined ? undefined : zoneLeft(zones, project.zoneId, to),
    problem:
      where?.kind === "project" && choice === undefined
        ? { message: "No model is available for a new thread." }
        : forward.error,
    canSend: place !== undefined && !forward.isPending,
    isPending: forward.isPending,
    /** Answers with the thread that has it. */
    send: (text: string): Effect.Effect<{ readonly id: ThreadId; readonly title: string }, Reason> =>
      place === undefined
        ? notDone("Choose where to first")
        : Effect.map(
            forward.run({
              ...place,
              message: { text: text.trim(), attachmentIds: [], forwards: places.map(fragmentId) },
            }),
            ({ id, title }) => ({ id, title: target?.title ?? title }),
          ),
  };
}
