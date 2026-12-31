import { sandboxesOf, sandboxFacets } from "@loft/client/equipment/sandboxes";
import type { Sandbox } from "@loft/client/equipment/sandboxes";
import { useShownZone } from "@loft/client/finding/shownZone";
import { fullName } from "@loft/client/projects/threadList";
import { isShownIn } from "@loft/client/projects/zoneOfPlace";
import {
  useEnvironmentProviders,
  useEnvironments,
  useMachines,
  useProjects,
  useTemplates,
} from "@loft/client/queries/lists";
import type { Project } from "@loft/domain/Project";
import { byId } from "@loft/domain/projectTree";

/** Those that are called the same are called by the way to them. */
const toldApart = (projects: ReadonlyArray<Project>) => {
  const known = byId(projects);
  const called = Map.groupBy(projects, ({ name }) => name);
  return projects.map(({ id, name }) => ({
    id,
    name: (called.get(name)?.length ?? 0) > 1 ? fullName(known, id) : name,
  }));
};

const useNamed = () => ({
  projects: toldApart(useProjects()),
  templates: useTemplates(),
  providers: useEnvironmentProviders(),
});
export const useSandboxFacets = () => sandboxFacets(useNamed());

/** All sandboxes, in whichever zone. */
export const useSandboxes = (): ReadonlyArray<Sandbox> =>
  sandboxesOf({ environments: useEnvironments(), machines: useMachines(), ...useNamed() });

/** Those of the zone that is shown. */
export function useShownSandboxes(): ReadonlyArray<Sandbox> {
  const zone = useShownZone();
  return useSandboxes().filter(({ environment }) => isShownIn(zone, environment.zones));
}
