import type { Project } from "@loft/domain/Project";
import { isAwaited } from "@loft/domain/Request";
import type { Request } from "@loft/domain/Request";
import type { Thread } from "@loft/domain/Thread";

import { projectIn } from "#/projects/indexes.ts";
import { needsPerson } from "#/timeline/awaited.ts";

/** A thread whose agent does nothing until the person has answered. */
export interface Waiting {
  readonly thread: Thread;
  /** What it asks; nothing where blocked or a command waits for what the person types. */
  readonly request: Request | undefined;
}

/** Since when it does. */
export const sinceWhen = ({ thread, request }: Waiting): number => request?.createdAt ?? thread.updatedAt;

/** All of them, subagents too, the one first that has waited longest. */
export const waitingIn = ({
  projects,
  threads,
  requests,
}: {
  readonly projects: ReadonlyArray<Project>;
  readonly threads: ReadonlyArray<Thread>;
  /** The open ones. */
  readonly requests: ReadonlyArray<Request>;
}): ReadonlyArray<Waiting> =>
  threads
    .flatMap((thread): ReadonlyArray<Waiting> => {
      const request = requests.find((one) => one.threadId === thread.id && isAwaited(one));
      const blocked =
        thread.result === "blocked" && thread.closedAt === null && !projectIn(projects, thread.projectId)?.settled;
      return request || needsPerson(thread) || blocked ? [{ thread, request }] : [];
    })
    .toSorted((one, other) => sinceWhen(one) - sinceWhen(other));
