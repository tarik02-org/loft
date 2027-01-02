import type { Project } from "./Project.ts";
import type { OlderInProject, Thread } from "./Thread.ts";

/** Who is inside of whom, as far as it is known. */
export interface Inside<Id> {
  readonly id: Id;
  readonly parentId: Id | null;
}

/** Current neighbours, not a subtree. Two projects at the root do not share a parent. */
export const inFamily = <Id>(a: Inside<Id>, b: Inside<Id>): boolean =>
  a.id === b.id || a.id === b.parentId || a.parentId === b.id || (a.parentId !== null && a.parentId === b.parentId);

/** How many may be within each other. Each may add instructions, which agents read with every message. */
export const DEEPEST = 20;

/** From the one at the top down to the one asked for, which is the last; empty if there is none. */
export function lineTo<Id, One extends Inside<Id>>(all: ReadonlyMap<Id, One>, id: Id | null): ReadonlyArray<One> {
  const line: Array<One> = [];
  let one = id === null ? undefined : all.get(id);
  // Two lists that were read at different times may disagree.
  while (one !== undefined && !line.includes(one)) {
    line.unshift(one);
    one = one.parentId === null ? undefined : all.get(one.parentId);
  }
  return line;
}

export const byId = <One extends Inside<unknown>>(all: ReadonlyArray<One>): ReadonlyMap<One["id"], One> =>
  new Map(all.map((one) => [one.id, one]));

/** All that is inside one, at any depth, each after the one that it is inside of. */
export function insideOf<Id, One extends Inside<Id>>(all: ReadonlyArray<One>, id: Id): ReadonlyArray<One> {
  const children = Map.groupBy(all, ({ parentId }) => parentId);
  const found: Array<One> = [];
  const seen = new Set<Id>([id]);
  const next = [id];
  for (let one = next.shift(); one !== undefined; one = next.shift()) {
    for (const child of children.get(one) ?? []) {
      if (!seen.has(child.id)) {
        seen.add(child.id);
        found.push(child);
        next.push(child.id);
      }
    }
  }
  return found;
}

/** Why one cannot go into another; nothing if it can. */
export function whyNotInside<Id>(all: ReadonlyArray<Inside<Id>>, id: Id, parentId: Id): string | undefined {
  const known = byId<Inside<Id>>(all);
  const line = lineTo<Id, Inside<Id>>(known, parentId);
  if (line.some((one) => one.id === id)) {
    return "A project cannot be inside itself, or inside one that is in it";
  }
  const depth = (one: Inside<Id>) => lineTo<Id, Inside<Id>>(known, one.id).length;
  const own = known.get(id);
  const above = own === undefined ? 0 : depth(own) - 1;
  const height = Math.max(1, ...insideOf<Id, Inside<Id>>(all, id).map((one) => depth(one) - above));
  return line.length + height > DEEPEST ? `Up to ${DEEPEST} projects can be within each other` : undefined;
}

/**
 * The one of a line that people mean by “this project”. Each thread that is begun in one gets a project of its own inside
 * it, which is no more than that thread to them until it has a name, another thread or something inside.
 */
export const meantOf = <One extends Pick<Project, "isNamed">>(
  line: ReadonlyArray<One>,
  hasMore: (one: One) => boolean,
): One | undefined => line.findLast((one) => one.isNamed || hasMore(one)) ?? line.at(-1);

/**
 * Those that are a project to a person, by their names: they have several threads or none, or a person has put others
 * inside. Any other one is the thread that it was made for, also with what the agent of that has started.
 */
export const groupsAmong = (
  projects: ReadonlyArray<Project>,
  /** In the order they were made. */
  threads: ReadonlyArray<Pick<Thread, "id" | "projectId" | "parent" | "startedBy">>,
  /** Those with threads that are not among these. */
  older: ReadonlyArray<Pick<OlderInProject, "projectId" | "count">>,
): ReadonlyArray<Project> => {
  // Subagents are a part of the thread that began them.
  const talking = Map.groupBy(
    threads.filter(({ parent }) => parent === null),
    ({ projectId }) => projectId,
  );
  const homes = new Map(threads.map(({ id, projectId }) => [id, projectId]));
  const counts = new Map(older.map(({ projectId, count }) => [projectId, count]));
  const holds = new Set(
    projects.flatMap(({ id, parentId }) => {
      const [first] = talking.get(id) ?? [];
      const starter = first?.startedBy?.threadId;
      const isStarted = starter !== undefined && homes.get(starter) === parentId;
      // Who began one that is not at hand, nobody knows.
      return isStarted || (first === undefined && counts.has(id)) ? [] : [parentId];
    }),
  );
  return projects
    .filter(({ id }) => holds.has(id) || Math.max(talking.get(id)?.length ?? 0, counts.get(id) ?? 0) !== 1)
    .toSorted((one, other) => one.name.localeCompare(other.name));
};

/** Those that others are inside of, and those without threads, which somebody made for that; by their names. */
export const parentsAmong = (
  projects: ReadonlyArray<Project>,
  threads: ReadonlyArray<Pick<Thread, "projectId">>,
  older: ReadonlyArray<Pick<OlderInProject, "projectId">>,
): ReadonlyArray<Project> => {
  const parents = new Set(projects.map(({ parentId }) => parentId));
  const talking = new Set([...threads, ...older].map(({ projectId }) => projectId));
  return projects
    .filter(({ id }) => parents.has(id) || !talking.has(id))
    .toSorted((one, other) => one.name.localeCompare(other.name));
};
