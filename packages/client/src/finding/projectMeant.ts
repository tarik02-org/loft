import type { Project, ProjectId } from "@loft/domain/Project";
import { byId, groupsAmong, lineTo, meantOf } from "@loft/domain/projectTree";

import { useOlder, useProjects, useThreads } from "#/queries/lists.ts";

/** The line of a project or of what is begun in it, and the one of it that people mean by “this project”. */
export function useProjectMeant(id: ProjectId | null | undefined): {
  readonly line: ReadonlyArray<Project>;
  readonly meant: Project | undefined;
} {
  const projects = useProjects();
  const groups = groupsAmong(projects, useThreads(), useOlder());
  const line = lineTo(byId(projects), id ?? null);
  return { line, meant: meantOf(line, (one) => groups.includes(one)) };
}
