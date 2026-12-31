import type { ProjectId } from "@loft/domain/Project";
import { byId, lineTo } from "@loft/domain/projectTree";
import { useState } from "react";

import { openIn } from "#/projects/threadList.ts";
import type { Branch } from "#/projects/threadList.ts";
import { useProjects } from "#/queries/lists.ts";

const idsOf = (branches: ReadonlyArray<Branch>): ReadonlyArray<ProjectId> => branches.map(({ project }) => project.id);

/** Of those that are chosen, the ones that are inside of no other: what is done to these is done to all in them. */
const outermost = (branches: ReadonlyArray<Branch>, chosen: ReadonlySet<ProjectId>): ReadonlyArray<Branch> =>
  branches.flatMap((branch) => (chosen.has(branch.project.id) ? [branch] : outermost(branch.children, chosen)));

/** Choosing several of those that are in a list. */
export function useChoosing(shown: ReadonlyArray<Branch>) {
  const [chosen, setChosen] = useState<ReadonlySet<ProjectId>>();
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
  };
}
