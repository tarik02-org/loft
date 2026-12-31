import * as Effect from "effect/Effect";
import { useDeleting } from "@loft/client/finding/deleting";
import type * as Project from "@loft/domain/Project";
import { useNavigate, useParams } from "@tanstack/react-router";

import { useAsk } from "#/components/projects/ProjectDialogs.tsx";

/** Deletes them once confirmed. Whoever is in one of them leaves it. */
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

/** Asks before deleting one or several projects. */
export function useDelete() {
  const ask = useAsk();
  return (projects: ReadonlyArray<Project.Project>, onDone?: () => void): void => {
    ask({ kind: "remove", projects, ...(onDone === undefined ? {} : { onDone }) });
  };
}
