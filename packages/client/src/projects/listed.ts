import type * as Thread from "@loft/domain/Thread";

import { firstToSay, standOf } from "#/projects/standing.ts";
import type { Stand } from "#/projects/standing.ts";
import { isBack, leadOf, markOfThread } from "#/projects/threadList.ts";
import type { Branch, Whereabouts } from "#/projects/threadList.ts";

// What a row of the list says, and where it leads. Each is one place to work in: a project, or a thread that is alone in
// its own. The threads of a project are inside of it, and have no rows.

/** The thread that a row is, unless it is a project. None where that is not at hand. */
export const aloneIn = ({ isProject, threads, settled }: Branch): Thread.Thread | undefined =>
  isProject ? undefined : (threads[0] ?? settled[0]);
/** What a person has named keeps that. */
export const nameOf = (branch: Branch): string =>
  (branch.project.isNamed ? undefined : aloneIn(branch)?.title) ?? branch.project.name;

/** Those of its subagents, and of theirs. */
function helpersIn(branch: Pick<Branch, "subagents">, id: Thread.ThreadId): ReadonlyArray<Thread.Thread> {
  const own = branch.subagents.filter(({ parent }) => parent?.threadId === id);
  return [...own, ...own.flatMap((one) => helpersIn(branch, one.id))];
}

/** How a thread stands, with its subagents. The one that is open is being looked at. */
export function standOfThread(branch: Branch, thread: Thread.Thread, at: Whereabouts): Stand | undefined {
  const { waiting, awaited, listening, repeating, isSettled } = branch;
  const helpers = helpersIn(branch, thread.id);
  const isAsked = helpers.some(({ id }) => waiting.includes(id));
  return standOf({
    mark: isAsked ? "needsYou" : markOfThread(branch, thread, thread.id === at.threadId),
    awaited: awaited[thread.id] ?? [],
    listening: listening[thread.id],
    repeats: !isSettled && repeating.includes(thread.id),
    worksBelow: helpers.some(({ state }) => state === "running"),
  });
}

/** The most pressing of all threads in one. */
export const standIn = (branch: Branch, at: Whereabouts, now: number): Stand | undefined =>
  firstToSay([
    ...[...branch.threads, ...branch.settled].map((thread) => standOfThread(branch, thread, at)),
    isBack(branch.project, now) ? standOf({ isBack: true }) : undefined,
  ]);
/** The same of several, with all inside of them. */
export const standAmong = (all: ReadonlyArray<Branch>, at: Whereabouts, now: number): Stand | undefined =>
  firstToSay(all.flatMap((one) => [standIn(one, at, now), standAmong(one.children, at, now)]));

/**
 * The thread that a press on a row leads to: one that needs the person, and from there the next one. Without any, a project
 * leads to where they were last in it, which only that knows.
 */
export function leadOfRow(branch: Branch, at: Whereabouts): Thread.ThreadId | undefined {
  if (!branch.isProject) {
    return aloneIn(branch)?.id ?? leadOf(branch);
  }
  const needing = branch.threads
    .filter((thread) => standOfThread(branch, thread, at)?.state === "needsYou")
    .toSorted((one, other) => one.updatedAt - other.updatedAt);
  return needing[(needing.findIndex(({ id }) => id === at.threadId) + 1) % needing.length]?.id;
}

/** Of these and all inside, those that a person knows as a project, within each other: also one thread, once that is named. */
export const projectsOnly = (branches: ReadonlyArray<Branch>): ReadonlyArray<Branch> =>
  branches.flatMap((branch) => {
    const [children, done] = [projectsOnly(branch.children), projectsOnly(branch.done)];
    return branch.isProject || branch.project.isNamed ? [{ ...branch, children, done }] : [...children, ...done];
  });
