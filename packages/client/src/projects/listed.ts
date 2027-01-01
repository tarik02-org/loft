import type * as Thread from "@loft/domain/Thread";

import { firstToSay, standOf } from "#/projects/standing.ts";
import type { Stand } from "#/projects/standing.ts";
import { isBack, leadOf, withHelpers } from "#/projects/threadList.ts";
import type { Branch, Whereabouts } from "#/projects/threadList.ts";

// What a row of the list says, and where it leads. Each is one place to work in: a project, or a thread that is alone in
// its own. The threads of a project are inside of it, and have no rows.

/** The thread that a row is, unless it is a project. None where that is not at hand. */
export const aloneIn = ({ isProject, threads, settled }: Branch): Thread.Thread | undefined =>
  isProject ? undefined : (threads[0] ?? settled[0]);
/** What a person has named keeps that. */
export const nameOf = (branch: Branch): string =>
  (branch.project.isNamed ? undefined : aloneIn(branch)?.title) ?? branch.project.name;

/** How a thread stands, with its subagents. The one that is open is being looked at. */
export const standOfThread = (branch: Branch, thread: Thread.Thread, at: Whereabouts): Stand | undefined =>
  standOf({
    ...withHelpers(branch, thread, true),
    unread: thread.unread && thread.id !== at.threadId,
    result: thread.state === "idle" ? thread.result : undefined,
    listening: branch.listening[thread.id],
    repeats: !branch.isSettled && branch.facts[thread.id]?.repeats === true,
  });

/** The most pressing of all threads in one. */
export const standIn = (branch: Branch, at: Whereabouts, now: number): Stand | undefined =>
  firstToSay([
    ...branch.threads.map((thread) => standOfThread(branch, thread, at)),
    ...branch.settled.map((thread) => {
      const { id, state } = thread;
      const facts = branch.facts[id];
      const live = state === "running" || facts?.needs || facts?.running || branch.awaited[id];
      return live || !branch.isProject ? standOfThread(branch, thread, at) : undefined;
    }),
    isBack(branch.project, now) ? standOf({ isBack: true }) : undefined,
  ]);
const isQuietSettled = (branch: Branch, now: number): boolean =>
  branch.isSettled && branch.mark === undefined && branch.children.length === 0 && !isBack(branch.project, now);

/** The same of several, with all inside of them. */
export const standAmong = (all: ReadonlyArray<Branch>, at: Whereabouts, now: number): Stand | undefined =>
  firstToSay(
    all.flatMap((one) => (isQuietSettled(one, now) ? [] : [standIn(one, at, now), standAmong(one.children, at, now)])),
  );

/**
 * The thread that a press on a row leads to: one that needs the person, and from there the next one. Without any, a project
 * leads to where they were last in it, which only that knows.
 */
export function leadOfRow(branch: Branch, at: Whereabouts): Thread.ThreadId | undefined {
  if (!branch.isProject) {
    return aloneIn(branch)?.id ?? leadOf(branch);
  }
  const urgent = branch.threads.filter((thread) => standOfThread(branch, thread, at)?.state === "needsYou");
  const needing = (
    urgent.length ? urgent : branch.threads.filter((thread) => thread.state === "failed" && thread.unread)
  ).toSorted((one, other) => one.updatedAt - other.updatedAt);
  return needing[(needing.findIndex(({ id }) => id === at.threadId) + 1) % needing.length]?.id;
}

/** Of these and all inside, those that a person knows as a project, within each other: also one thread, once that is named. */
export const projectsOnly = (branches: ReadonlyArray<Branch>): ReadonlyArray<Branch> =>
  branches.flatMap((branch) => {
    const [children, done] = [projectsOnly(branch.children), projectsOnly(branch.done)];
    return branch.isProject || branch.project.isNamed ? [{ ...branch, children, done }] : [...children, ...done];
  });
