import type { Project, ProjectId } from "@loft/domain/Project";
import { inFamily } from "@loft/domain/projectTree";

import type { MoveTo } from "#/queries/projects.ts";

type Row = Pick<Project, "id" | "name" | "parentId">;

export interface FamilyChange {
  readonly gain: ReadonlyArray<string>;
  readonly lose: ReadonlyArray<string>;
}

/** Compare both ends of each relationship: other rows may be moving too. */
export function movingFamily(
  projects: ReadonlyArray<Row>,
  moved: ReadonlyArray<Row>,
  to: MoveTo,
): ReadonlyMap<ProjectId, FamilyChange> {
  const ids = new Set(moved.map(({ id }) => id));
  const parentId = to.name === undefined ? to.parentId : Symbol(to.name);
  const after = (row: Row) => (ids.has(row.id) ? { id: row.id, parentId } : row);
  const ordered = projects.toSorted((a, b) => a.name.localeCompare(b.name));
  const changes = new Map<ProjectId, FamilyChange>();

  for (const here of projects) {
    if (!ids.has(here.id)) {
      continue;
    }

    const gain: Array<string> = [];
    const lose: Array<string> = [];
    const next = after(here);
    for (const other of ordered) {
      const was = inFamily(here, other);
      const will = inFamily<ProjectId | symbol>(next, after(other));
      if (was !== will) {
        (will ? gain : lose).push(other.name);
      }
    }

    if (to.name !== undefined) {
      gain.unshift(to.name);
    }
    changes.set(here.id, { gain, lose });
  }
  return changes;
}
