import type { ProjectId } from "@loft/domain/Project";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import { byId, lineTo } from "@loft/domain/projectTree";
import { useState } from "react";

import type { Branch } from "#/projects/threadList.ts";
import { useProjects } from "#/queries/lists.ts";

/** Those of a project that can be chosen by themselves: it speaks for its only one, as everywhere. */
export const threadsToChoose = ({ threads }: Pick<Branch, "threads">): ReadonlyArray<Thread> =>
  threads.length > 1 ? threads : [];

/** All of these with what goes on inside of them. */
export const openIn = (branches: ReadonlyArray<Branch>): ReadonlyArray<Branch> =>
  branches.flatMap((branch) => [branch, ...openIn(branch.children)]);

/** What stands for all of these while several are chosen. */
const idsOf = (branches: ReadonlyArray<Branch>): ReadonlyArray<ProjectId | ThreadId> =>
  branches.flatMap((branch) => [branch.project.id, ...threadsToChoose(branch).map(({ id }) => id)]);

/** Of those that are chosen, the ones that are inside of no other: what is done to these is done to all in them. */
const outermost = (branches: ReadonlyArray<Branch>, chosen: ReadonlySet<ProjectId | ThreadId>): ReadonlyArray<Branch> =>
  branches.flatMap((branch) => (chosen.has(branch.project.id) ? [branch] : outermost(branch.children, chosen)));

/** Choosing several of those that are in a list. */
export function useChoosing(shown: ReadonlyArray<Branch>) {
  const [chosen, setChosen] = useState<ReadonlySet<ProjectId | ThreadId>>();
  const projects = useProjects();
  const all = openIn(shown);
  const selected = all.filter(({ project }) => chosen?.has(project.id));
  const isAll = selected.length === all.length;
  return {
    /** While somebody chooses several, those; nothing at other times. */
    chosen,
    selected,
    /** Those of them that are inside of no other. */
    outermost: chosen === undefined ? [] : outermost(shown, chosen),
    /** Threads that are chosen by themselves, and not with their project. */
    loose: all.flatMap((branch) =>
      chosen?.has(branch.project.id) === true ? [] : threadsToChoose(branch).filter(({ id }) => chosen?.has(id)),
    ),
    isAll,
    /** Begins with none; nothing where there are none to choose. */
    begin:
      all.length === 0
        ? undefined
        : () => {
            setChosen(new Set());
          },
    leave: () => {
      setChosen(undefined);
    },
    /** Chooses all, or none if all are. */
    turnAll: () => {
      setChosen(new Set(isAll ? [] : idsOf(all)));
    },
    /** Chooses one with all that goes on inside of it, or leaves them. The first one begins it. */
    choose: (id: ProjectId) => {
      const next = new Set(chosen);
      const inside = openIn(all.filter(({ project }) => project.id === id));
      if (next.has(id)) {
        // What it is inside of is then no longer chosen with all that it has.
        [...idsOf(inside), ...lineTo(byId(projects), id).map((one) => one.id)].forEach((one) => {
          next.delete(one);
        });
      } else {
        idsOf(inside).forEach((one) => {
          next.add(one);
        });
      }
      setChosen(next);
    },
    /** The same for a single thread of a project with several. */
    chooseThread: ({ id, projectId }: Thread) => {
      const next = new Set(chosen);
      if (next.delete(id)) {
        lineTo(byId(projects), projectId).forEach((one) => {
          next.delete(one.id);
        });
      } else {
        next.add(id);
      }
      setChosen(next);
    },
  };
}
