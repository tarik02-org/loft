import type { Grant, Limits } from "./Auth.ts";
import { levelNamed, saidBy } from "./Level.ts";
import type { Level } from "./Level.ts";
import type { LevelId } from "./LevelId.ts";
import type { Environment } from "./Environment.ts";
import { ProjectId } from "./Project.ts";
import type { Project } from "./Project.ts";
import { lineTo } from "./projectTree.ts";
import { ZoneId } from "./Zone.ts";
import { isIn } from "./Zones.ts";

// Whether an access from outside may do something in a project, and how far. All that asks this asks here.

/** A project with all that it is inside of, from the top down: `lineTo`. */
type Line = ReadonlyArray<Pick<Project, "id" | "zoneId">>;

/**
 * How closely a place is about the project: a project that it is inside of, the nearer the more, then its zone, then all
 * there is.
 */
const nearness = ({ reach }: Grant, line: Line): number | undefined => {
  switch (reach._tag) {
    case "Projects": {
      const at = line.findLastIndex(({ id }) => reach.projectIds.includes(id));
      return at === -1 ? undefined : at + 3;
    }
    case "Zones":
      return line.at(-1) !== undefined && reach.zoneIds.some((id) => id === line.at(-1)?.zoneId) ? 2 : undefined;
    case "Everywhere":
      return 1;
  }
};

/** The levels that hold in a project: those of the nearest places. Of several, the strictest counts. None where it does not reach. */
function idsAt(limits: Limits, line: Line): ReadonlyArray<LevelId> {
  if (line.length === 0) {
    return [];
  }
  const found = limits.flatMap((grant) => {
    const near = nearness(grant, line);
    return near === undefined ? [] : [{ near, level: grant.level }];
  });
  const nearest = Math.max(...found.map(({ near }) => near));
  return found.filter(({ near }) => near === nearest).map(({ level }) => level);
}
export const levelsAt = (limits: Limits, line: Line, made: ReadonlyArray<Level>): ReadonlyArray<Level> =>
  idsAt(limits, line).map((id) => levelNamed(made, id));

/**
 * How far an agent goes that it has a hand in. Its words may come to where it does not reach, such as with an answer:
 * there all of its levels count, and that for reading if it has none any more.
 */
export function idsOver(limits: Limits, line: Line): ReadonlyArray<LevelId> {
  const here = idsAt(limits, line);
  const all = here.length > 0 ? here : limits.map(({ level }) => level);
  return all.length > 0 ? all : ["read"];
}
export const levelsOver = (limits: Limits, line: Line, made: ReadonlyArray<Level>): ReadonlyArray<Level> =>
  idsOver(limits, line).map((id) => levelNamed(made, id));

/** Whether one that these levels hold writes to threads, starts and stops them itself, or only reads. */
export const actsWith = (levels: ReadonlyArray<Level>): boolean =>
  levels.length > 0 && levels.every((level) => saidBy(level, "threads")?.word !== "never");
/** What somebody can do who has a shell. Nobody can be asked there. */
const IN_A_SHELL = ["files.read", "files.change", "commands"] as const;
/**
 * Whether it may have a shell in an environment: where it reaches a project that has it, all has to be allowed there. One
 * that no project has goes by its zones.
 */
export function entersEnvironment(
  limits: Limits,
  { id, zones, target }: Pick<Environment, "id" | "zones" | "target">,
  projects: ReadonlyMap<ProjectId, Project>,
  made: ReadonlyArray<Level>,
): boolean {
  const having = [...projects.values()].filter(({ environmentIds }) => environmentIds.includes(id));
  // Whoever has it in all zones reaches it by any of those that an access names.
  const reached = limits.flatMap(({ reach }) => (reach._tag === "Zones" ? reach.zoneIds : []));
  const zoneIds = (zones._tag === "All" ? reached : zones.zoneIds).filter((zoneId) => isIn(zones, zoneId));
  // Of an environment that is in no zone only an access to everything has any.
  const nowhere = { id: ProjectId.make(""), zoneId: ZoneId.make("") };
  const lines =
    having.length > 0
      ? having.map((project): Line => lineTo<ProjectId, Project>(projects, project.id))
      : (zoneIds.length > 0 ? zoneIds : [nowhere.zoneId]).map((zoneId): Line => [{ ...nowhere, zoneId }]);
  const isWhole = target._tag === "Local" || target._tag === "Computer";
  const all = [...IN_A_SHELL, ...(isWhole ? (["computers"] as const) : [])];
  return lines.some((line) => {
    const levels = levelsAt(limits, line, made);
    return levels.length > 0 && levels.every((level) => all.every((what) => saidBy(level, what)?.word === "allow"));
  });
}
/** Whether it does so anywhere. */
export const actsSomewhere = (limits: Limits, made: ReadonlyArray<Level>): boolean =>
  limits.some(({ level }) => actsWith([levelNamed(made, level)]));

/** Whether it reaches what is kept for a zone, or without one for all of Loft. */
export const reachesZone = (limits: Limits, zoneId: ZoneId | null): boolean =>
  limits.some(
    ({ reach }) =>
      reach._tag === "Everywhere" || (reach._tag === "Zones" && (zoneId === null || reach.zoneIds.includes(zoneId))),
  );
