import type { Reason } from "@loft/utils/Reason";
import { orTell, tell } from "@loft/plugin/client/tell";
import { useStart } from "@loft/plugin/client/start";
import * as Effect from "effect/Effect";
import type { Project } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import * as Plural from "@loft/utils/Plural";

import { openIn, plannedIn } from "#/projects/threadList.ts";
import type { Branch } from "#/projects/threadList.ts";
import { useUpdateProjects } from "#/queries/projects.ts";
import { useSettleThread } from "#/queries/threads.ts";
import { branchNow } from "#/queries/together.ts";

/** Something that was done, and can be taken back. */
export interface Undoable {
  readonly says: string;
  /** Takes it back. */
  readonly undo: Effect.Effect<unknown, Reason>;
  /** What is told where that did not work. */
  readonly notUndone: string;
}
/** Tells that it is done, with the way back. */
export const tellDone = ({ says, undo, notUndone }: Undoable) =>
  tell({ says, action: { name: "Undo", run: undo.pipe(orTell(notUndone)) } });

/** Behind what is said as something is settled, as that rests from then on: ` · 2 automations paused`. */
const pausedWords = (planned: number): string =>
  planned === 0 ? "" : ` · ${Plural.count(planned, "automation")} paused`;

/** What rows do that are gone from their place with it: so the list does it. */
export function useListDoings() {
  const start = useStart();
  const update = useUpdateProjects();
  const updateThread = useSettleThread();
  const settle = (shown: ReadonlyArray<Branch>, settled: boolean, threads: ReadonlyArray<Thread> = []) => {
    // A list may leave out some of what is inside of them.
    const branches = shown.map((one) => branchNow(one.project.id) ?? one);
    const [name, ...others] = [...branches.map(({ project }) => project.name), ...threads.map(({ title }) => title)];
    const counted = [
      ...(branches.length === 0 ? [] : [Plural.count(branches.length, "project", "projects")]),
      ...(threads.length === 0 ? [] : [Plural.count(threads.length, "thread", "threads")]),
    ];
    const change = (projects: ReadonlyArray<Branch>, to: boolean) =>
      Effect.all(
        [
          ...(projects.length === 0
            ? []
            : [update.run({ projectIds: projects.map(({ project }) => project.id), change: { settled: to } })]),
          ...threads.map(({ id }) => updateThread.run({ threadId: id, settled: to })),
        ],
        { concurrency: "unbounded" },
      );
    const all = threads.length === 0 ? "all projects" : branches.length === 0 ? "all threads" : "all of them";
    const only = branches.length === 0 ? "the thread" : "the project";
    const not = (to: boolean) => `Couldn't ${to ? "settle" : "reopen"} ${others.length === 0 ? only : all}`;
    start(
      change(branches, settled).pipe(
        tellDone({
          says: `${settled ? "Settled" : "Reopened"}: ${others.length === 0 ? name : counted.join(", ")}${pausedWords(settled ? plannedIn(branches) : 0)}`,
          // What rests inside of one is settled with it, and comes back with it.
          undo: change(settled ? openIn(branches) : branches, !settled),
          notUndone: not(!settled),
        }),
        orTell(not(settled)),
      ),
    );
  };
  return { settle };
}

/** Has one or several out of the way until a time. */
export function useSnoozing(projects: ReadonlyArray<Project>) {
  const update = useUpdateProjects();
  const isOne = projects.length === 1;
  const change = (snoozedUntil: number | null) =>
    update.run({ projectIds: projects.map(({ id }) => id), change: { snoozedUntil } });
  const done: Undoable = {
    says: `Snoozed: ${isOne ? projects[0]?.name : `${projects.length} projects`}`,
    undo: change(null),
    notUndone: isOne ? "Couldn't wake the project" : "Couldn't wake all projects",
  };
  return { change, done, notDone: isOne ? "Couldn't snooze the project" : "Couldn't snooze all projects" };
}
