import { useStart } from "@loft/plugin/client/start";
import * as Effect from "effect/Effect";
import type * as Project from "@loft/domain/Project";
import { insideOf } from "@loft/domain/projectTree";
import { useState } from "react";

import { tellDone } from "#/finding/listDoings.ts";
import type { Whereabouts } from "#/projects/threadList.ts";
import { useProjects } from "#/queries/lists.ts";
import { useRemoveProjects, useRestoreProjects } from "#/queries/projects.ts";
import { knownNow } from "#/queries/together.ts";

/** All that is inside of these, at any depth. */
const allInside = (projects: ReadonlyArray<Project.Project>, all: ReadonlyArray<Project.Project>) =>
  projects.flatMap(({ id }) => insideOf(all, id));

/** Whether it has to be asked first what becomes of others. */
export const hasInside = (projects: ReadonlyArray<Project.Project>): boolean =>
  allInside(projects, knownNow().projects).length > 0;

/** Deletes projects, of which none is inside of another, and tells of it with the way back. */
export function useDeleting() {
  const remove = useRemoveProjects();
  const restore = useRestoreProjects();
  const start = useStart();
  return {
    /** Whether somebody is in what goes. They leave it first: what is shown of it would be asked for again. */
    isIn: (
      { threadId, projectId }: Whereabouts,
      projects: ReadonlyArray<Project.Project>,
      children?: Project.Children,
    ): boolean => {
      const known = knownNow();
      const shown = known.threads.find((thread) => thread.id === threadId)?.projectId ?? projectId;
      const inside = children === "remove" ? allInside(projects, known.projects) : [];
      return [...projects, ...inside].some(({ id }) => id === shown);
    },
    remove: (projects: ReadonlyArray<Project.Project>, children?: Project.Children) => {
      const removed = remove.run({ projectIds: projects.map(({ id }) => id), children });
      return Effect.flatMap(removed, ({ gone, refusal }) => {
        const [first, ...others] = projects.filter(({ id }) => gone.includes(id));
        if (first !== undefined) {
          const isOne = others.length === 0;
          // Whoever has asked for it, such as a dialog, may be gone by then.
          start(
            Effect.void.pipe(
              tellDone({
                says: `Deleted: ${isOne ? first.name : `${gone.length} projects`}`,
                undo: restore.run(gone),
                notUndone: isOne ? "Couldn't restore the project" : "Couldn't restore all projects",
              }),
            ),
          );
        }
        return refusal === undefined ? Effect.void : Effect.fail(refusal);
      });
    },
  };
}

/** What is asked before projects are deleted that have others inside. */
export function useChildrenOf(removed: ReadonlyArray<Project.Project>) {
  const [first] = removed;
  const projects = useProjects();
  // They are gone before the dialog is.
  const [count] = useState(() => allInside(removed, projects).length);
  const [children, setChildren] = useState<Project.Children>("keep");
  const parent = projects.find((one) => one.id === first?.parentId);
  const above = removed.some((one) => one.parentId !== first?.parentId)
    ? "to where these are"
    : parent === undefined
      ? "to the top"
      : `into ${parent.name}`;
  const isOne = count === 1;
  return {
    title: `Delete ${removed.length === 1 ? `“${first?.name}”` : `${removed.length} projects`}?`,
    label: isOne ? "The project inside" : `The ${count} projects inside`,
    options: [
      { id: "keep" as const, name: `${isOne ? "Goes" : "Go"} ${above}` },
      { id: "remove" as const, name: `${isOne ? "Is" : "Are"} deleted too` },
    ],
    value: children,
    onChange: setChildren,
  };
}
