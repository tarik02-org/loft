import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";

import type { Branch, Sections } from "#/projects/threadList.ts";

// By what the rows of a list of projects are known, wherever in it they go, and what each of them is in.

export const ofProject = (id: ProjectId): string => `project:${id}`;
export const ofThread = (id: ThreadId): string => `thread:${id}`;
/** What unfolds to the settled threads of a project. */
export const ofSettled = (id: ProjectId): string => `settled:${id}`;
/** What unfolds to those inside of a project that are done. */
export const ofDone = (id: ProjectId): string => `done:${id}`;
export const SETTLED = "settled";
export const SNOOZED = "snoozed";

function homesAmong(
  branches: ReadonlyArray<Branch>,
  name: string,
  around: ReadonlyArray<string>,
): ReadonlyArray<string> | undefined {
  for (const { project, threads, settled, children, done } of branches) {
    const own = ofProject(project.id);
    const within = [own, ...around];
    const found =
      own === name
        ? around
        : threads.some(({ id }) => ofThread(id) === name)
          ? within
          : settled.some(({ id }) => ofThread(id) === name)
            ? [ofSettled(project.id), ...within]
            : (homesAmong(children, name, within) ?? homesAmong(done, name, [ofDone(project.id), ...within]));
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/** What a row is in that may be folded, from the inside out; nothing for one that is not of these. */
export const homesIn =
  ({ pinned, active, snoozed, settled }: Sections) =>
  (name: string): ReadonlyArray<string> | undefined =>
    homesAmong([...pinned, ...active], name, []) ??
    homesAmong(snoozed, name, [SNOOZED]) ??
    homesAmong(settled, name, [SETTLED]);
