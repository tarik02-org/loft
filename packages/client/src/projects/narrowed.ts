import type { EnvironmentId } from "@loft/domain/Environment";
import type { Project, ProjectId } from "@loft/domain/Project";
import { lineTo } from "@loft/domain/projectTree";

import type { Branch } from "#/projects/threadList.ts";

/** What somebody wants to see alone. Nothing of a kind is all of it. */
export interface Narrowed {
  readonly projects: ReadonlySet<ProjectId>;
  readonly environments: ReadonlySet<EnvironmentId>;
}

export const NOT_NARROWED: Narrowed = { projects: new Set(), environments: new Set() };

type IsMeant = (project: Project) => boolean;

/** Whether one is among them: a project that is chosen has all that is inside of it. */
export const meantBy =
  (
    { projects, environments }: Narrowed,
    all: ReadonlyMap<ProjectId, Project>,
    environmentsOf: (project: Project) => ReadonlyArray<EnvironmentId>,
  ): IsMeant =>
  (project) =>
    (projects.size === 0 || lineTo(all, project.id).some(({ id }) => projects.has(id))) &&
    (environments.size === 0 || environmentsOf(project).some((id) => environments.has(id)));

/** Those that are meant, and those that such a one is inside of. */
export const narrowed = (branches: ReadonlyArray<Branch>, isMeant: IsMeant): ReadonlyArray<Branch> => {
  const kept: Branch[] = [];
  for (const branch of branches) {
    const children = narrowed(branch.children, isMeant);
    const done = narrowed(branch.done, isMeant);
    if (children.length + done.length > 0 || isMeant(branch.project)) {
      kept.push(children === branch.children && done === branch.done ? branch : { ...branch, children, done });
    }
  }
  return kept.length === branches.length && kept.every((one, i) => one === branches[i]) ? branches : kept;
};
