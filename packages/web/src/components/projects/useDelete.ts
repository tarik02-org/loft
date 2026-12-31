import { orTell } from "@loft/plugin/client/tell";
import { useStart } from "@loft/plugin/client/start";
import * as Effect from "effect/Effect";
import { hasInside, useDeleting } from "@loft/client/finding/deleting";
import type * as Project from "@loft/domain/Project";
import { useNavigate, useParams } from "@tanstack/react-router";

import { useAsk } from "#/components/projects/ProjectDialogs.tsx";

/** Deletes them at once, where nothing has to be asked first. Whoever is in one of them leaves it. */
export function useDeleteNow() {
  const { isIn, remove } = useDeleting();
  const navigate = useNavigate();
  const at = useParams({ strict: false });
  return (projects: ReadonlyArray<Project.Project>, children?: Project.Children) =>
    Effect.andThen(
      isIn(at, projects, children) ? Effect.promise(() => navigate({ to: "/" })) : Effect.void,
      remove(projects, children),
    );
}

/** The same, and asks first what becomes of others that are inside. */
export function useDelete() {
  const ask = useAsk();
  const deleteNow = useDeleteNow();
  const start = useStart();
  return (projects: ReadonlyArray<Project.Project>, onDone?: () => void): void => {
    if (hasInside(projects)) {
      ask({ kind: "remove", projects, ...(onDone === undefined ? {} : { onDone }) });
      return;
    }
    onDone?.();
    start(
      deleteNow(projects).pipe(
        orTell(projects.length === 1 ? "Couldn't delete the project" : "Couldn't delete all projects"),
      ),
    );
  };
}
