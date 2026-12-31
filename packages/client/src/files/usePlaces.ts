import type { Project } from "@loft/domain/Project";
import { useMemo } from "react";

import { useEnvironments } from "#/queries/lists.ts";
import { useProjectFolders } from "#/queries/folders.ts";
import { attachedIn } from "#/equipment/environments.ts";
import { placesOf } from "#/files/filePlaces.ts";

/** Where the files of a project are. */
export function usePlaces({ id, environmentIds }: Pick<Project, "id" | "environmentIds">) {
  const environments = useEnvironments();
  const { data: folders, error } = useProjectFolders(id);
  // Trees and their effects go by whether it is the same.
  const places = useMemo(
    () => placesOf(folders ?? [], attachedIn(environments, environmentIds)),
    [folders, environments, environmentIds],
  );
  return { places, isKnown: folders !== undefined, error };
}
