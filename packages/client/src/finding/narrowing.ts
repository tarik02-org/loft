import { allEnvironmentIds } from "#/equipment/ofThread.ts";
import { meantBy, NOT_NARROWED } from "#/projects/narrowed.ts";
import type { Narrowed } from "#/projects/narrowed.ts";
import { isShownIn } from "#/projects/zoneOfPlace.ts";
import { useEnvironments, useOlder, useProjects, useThreads } from "#/queries/lists.ts";
import type { Project } from "@loft/domain/Project";
import { byId, groupsAmong } from "@loft/domain/projectTree";
import { onlyIn } from "@loft/domain/Zones";
import { createStore, useStore } from "zustand";

import { useShownZone } from "#/finding/shownZone.ts";

/** Kept for as long as the app is open: somebody goes to a thread, and comes back to the same list. */
const store = createStore<Narrowed>(() => NOT_NARROWED);
export const narrow = store.setState;

/** Which can be chosen to be shown alone, and are. One that cannot be any more is none: nobody could let go of it. */
export function useNarrowing() {
  const { projects: ids, environments: wanted } = useStore(store);
  const zone = useShownZone();
  const all = useProjects().filter(({ zoneId }) => isShownIn(zone, onlyIn(zoneId)));
  const threads = useThreads();
  const older = useOlder();
  const environments = useEnvironments().filter(({ zones }) => isShownIn(zone, zones));
  const projects = byId(all);
  const offered = {
    projects: groupsAmong(all, threads, older),
    environments: environments.length > 1 ? environments : [],
  };
  const chosen: Narrowed = {
    projects: new Set(offered.projects.flatMap(({ id }) => (ids.has(id) ? [id] : []))),
    environments: new Set(offered.environments.flatMap(({ id }) => (wanted.has(id) ? [id] : []))),
  };
  const isChosen = meantBy(chosen, projects, (project) =>
    allEnvironmentIds(project, { threads, projects: all, environments }),
  );
  return {
    offered,
    chosen,
    isNarrowed: chosen.projects.size + chosen.environments.size > 0,
    isMeant: (project: Project) => projects.has(project.id) && isChosen(project),
  };
}
