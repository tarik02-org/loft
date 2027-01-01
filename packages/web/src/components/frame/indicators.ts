import { machineState } from "@loft/client/equipment/machines";
import { withWords, wordsOf } from "@loft/client/equipment/ofThread";
import type { Environment, EnvironmentId } from "@loft/domain/Environment";
import type { Machine } from "@loft/domain/Machine";
import type { Project } from "@loft/domain/Project";
import type { Request } from "@loft/domain/Request";
import type { Thread } from "@loft/domain/Thread";
import type { Connected } from "@loft/plugin/web/Connections";

export type Dot = "error" | "warning";

export function connectionDot(items: ReadonlyArray<Pick<Connected, "state" | "waiting">>): Dot | undefined {
  let attention = false;
  for (const { state, waiting = 0 } of items) {
    if (state?._tag === "Off") {
      continue;
    }
    if (state?._tag === "Broken" && !state.needsPerson) {
      return "error";
    }
    attention ||= state?._tag === "Broken" || waiting > 0;
  }
  return attention ? "warning" : undefined;
}

export function isStuck(
  machine: Pick<Machine, "queued" | "state" | "wanted" | "problem" | "isAway" | "isRenewing" | "isOff">,
) {
  const { tone } = machineState(machine);
  return (
    machine.isOff !== true &&
    (tone === "trouble" || tone === "away" || (machine.queued !== undefined && machine.queued.refused !== null))
  );
}

interface Work {
  readonly projects: ReadonlyArray<Project>;
  readonly threads: ReadonlyArray<Thread>;
}

export function usesUnreachable(
  { threads, projects }: Work,
  environments: ReadonlyArray<Pick<Environment, "name" | "id" | "zones">>,
  down: ReadonlySet<EnvironmentId>,
  zone?: string,
) {
  if (down.size === 0) {
    return false;
  }

  const here = new Map(
    projects
      .filter((one) => one.settled !== true && (zone === undefined || one.zoneId === zone))
      .map((one) => [one.id, one]),
  );

  return threads.some((thread) => {
    const project = here.get(thread.projectId);
    if (project === undefined || thread.closedAt !== null || thread.parent !== null) {
      return false;
    }

    const words =
      thread.startedBy === null ? (thread.equipment ?? []) : wordsOf(thread, { threads, projects, environments });
    return withWords(project, words, environments).environmentIds.some((id) => down.has(id));
  });
}

export function approvalsFor(
  { projects, threads, requests }: Work & { readonly requests: ReadonlyArray<Pick<Request, "ask" | "threadId">> },
  kind: string,
  zone?: string,
) {
  return requests.filter(({ ask, threadId }) => {
    if (ask._tag !== "Approval" || ask.action.kind !== kind) {
      return false;
    }
    if (zone === undefined) {
      return true;
    }
    const project = threads.find((one) => one.id === threadId)?.projectId;
    return projects.some((one) => one.id === project && one.zoneId === zone);
  }).length;
}
