import type { Grant, Limits, Reach } from "@loft/domain/Auth";
import { levelNamed } from "@loft/domain/Level";
import type { Level } from "@loft/domain/Level";
import type { LevelId } from "@loft/domain/LevelId";
import type * as Project from "@loft/domain/Project";
import { byId } from "@loft/domain/projectTree";
import type * as Zone from "@loft/domain/Zone";

import { fullName } from "#/projects/threadList.ts";

/** What somebody has chosen so far for some places. What was chosen for another kind of place stays, for when they go back to it. */
export interface GrantDraft {
  /** Tells it from the others. */
  readonly key: number;
  readonly level: LevelId;
  readonly place: Reach["_tag"];
  readonly projectIds: ReadonlyArray<Project.ProjectId>;
  readonly zoneIds: ReadonlyArray<Zone.ZoneId>;
}
export type LimitsDraft = ReadonlyArray<GrantDraft>;

const NOTHING_YET: Omit<GrantDraft, "key"> = { level: "read", place: "Projects", projectIds: [], zoneIds: [] };
export const NO_LIMITS_YET: LimitsDraft = [{ ...NOTHING_YET, key: 0 }];

export const withOneMore = (draft: LimitsDraft): LimitsDraft => [
  ...draft,
  { ...NOTHING_YET, key: Math.max(-1, ...draft.map(({ key }) => key)) + 1 },
];

/** Those that there are, to be changed. */
export const draftOf = (limits: Limits): LimitsDraft =>
  limits.map(({ level, reach }, key) => ({
    ...NOTHING_YET,
    key,
    level,
    place: reach._tag,
    ...(reach._tag === "Projects" ? { projectIds: reach.projectIds } : {}),
    ...(reach._tag === "Zones" ? { zoneIds: reach.zoneIds } : {}),
  }));

function grantOf({ level, place, projectIds, zoneIds }: GrantDraft): Grant {
  switch (place) {
    case "Everywhere":
      return { level, reach: { _tag: place } };
    case "Projects":
      if (projectIds.length === 0) {
        throw new Error("Choose a project");
      }
      return { level, reach: { _tag: place, projectIds } };
    case "Zones":
      if (zoneIds.length === 0) {
        throw new Error("Choose a zone");
      }
      return { level, reach: { _tag: place, zoneIds } };
  }
}
/** Refuses what would reach nothing. */
export const limitsOf = (draft: LimitsDraft): Limits => draft.map(grantOf);

interface Known {
  readonly projects: ReadonlyArray<Pick<Project.Project, "id" | "parentId" | "name">>;
  readonly zones: ReadonlyArray<Pick<Zone.Zone, "id" | "name">>;
  readonly levels: ReadonlyArray<Level>;
}

/** The most that are named in a line, of anything. */
const NAMED = 3;
const inShort = (names: ReadonlyArray<string>, between: string): string =>
  names.length <= NAMED + 1
    ? names.join(between)
    : [...names.slice(0, NAMED), `${names.length - NAMED} more`].join(between);

/** Where it is, by the names of what is still there. */
function placeText(reach: Reach, { projects, zones }: Pick<Known, "projects" | "zones">, isAlone: boolean): string {
  switch (reach._tag) {
    case "Everywhere":
      return isAlone ? "all projects" : "all other projects";
    case "Projects": {
      const known = byId(projects);
      const names = reach.projectIds.filter((id) => known.has(id)).map((id) => fullName(known, id));
      return inShort(names, ", ") || "nothing, because all of it was deleted";
    }
    case "Zones": {
      const names = zones.filter(({ id }) => reach.zoneIds.includes(id)).map(({ name }) => name);
      return inShort(names, ", ") || "nothing, because all of it was deleted";
    }
  }
}

/** What an access may do and where, in one line. */
export function limitsText(limits: Limits | null, known: Known): string {
  if (limits === null) {
    return "Full access to everything";
  }
  return inShort(
    limits.map(
      ({ level, reach }) => `${levelNamed(known.levels, level).name}: ${placeText(reach, known, limits.length === 1)}`,
    ),
    "; ",
  );
}
