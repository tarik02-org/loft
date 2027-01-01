import type { Found, FoundThread, ItemPlace } from "@loft/domain/Search";
import type { Speaker } from "@loft/domain/Speaker";
import type * as Thread from "@loft/domain/Thread";
import type * as Project from "@loft/domain/Project";
import type * as Zone from "@loft/domain/Zone";
import { byId, insideOf } from "@loft/domain/projectTree";
import * as SearchWords from "@loft/utils/SearchWords";

import { threadIndex } from "#/projects/indexes.ts";
import { fullName } from "#/projects/threadList.ts";

import type { Entry } from "#/projects/threadList.ts";

/** What a person may narrow a search to; `null` is all of it. */
export interface SearchFilters {
  readonly who: Speaker | null;
  readonly projectId: Project.ProjectId | null;
  readonly zoneId: Zone.ZoneId | null;
  readonly settled: boolean | null;
}
export const NO_FILTERS: SearchFilters = { who: null, projectId: null, zoneId: null, settled: null };

/** The projects that filters leave, by what the sidebar knows of them; nothing when they leave all. */
export function projectsFor(
  { projectId, zoneId, settled }: SearchFilters,
  projects: ReadonlyArray<Project.Project>,
  settledOnes: ReadonlyArray<Entry>,
): ReadonlyArray<Project.ProjectId> | undefined {
  if (projectId === null && zoneId === null && settled === null) {
    return undefined;
  }
  const inside = projectId === null ? undefined : new Set(insideOf(projects, projectId).map(({ id }) => id));
  const isSettled = new Set(settledOnes.map(({ project }) => project.id));
  return projects
    .filter(
      (one) =>
        (inside === undefined || one.id === projectId || inside.has(one.id)) &&
        (zoneId === null || one.zoneId === zoneId) &&
        (settled === null || isSettled.has(one.id) === settled),
    )
    .map(({ id }) => id);
}

export interface FoundProject {
  readonly project: Project.Project;
  /** What it is inside of; empty at the top. */
  readonly within: string;
}
const MOST_PROJECTS = 6;
const MOST_TITLES = 6;

/**
 * Of `only` these, or of all, those with all words in their names and in those of what they are inside of, and at least one in their own; the best
 * and the last used first. One that is called as its only thread is found by that.
 */
export function findProjects(
  projects: ReadonlyArray<Project.Project>,
  threads: ReadonlyArray<Pick<Thread.Thread, "projectId" | "title">>,
  query: string,
  only?: ReadonlyArray<Project.ProjectId>,
): ReadonlyArray<FoundProject> {
  const words = SearchWords.of(query);
  if (words.length === 0) {
    return [];
  }
  const known = byId(projects);
  const titles = Map.groupBy(threads, ({ projectId }) => projectId);
  return projects
    .flatMap((project): ReadonlyArray<FoundProject> => {
      const { name } = project;
      const within = project.parentId === null ? "" : fullName(known, project.parentId);
      const isFound =
        only?.includes(project.id) !== false &&
        SearchWords.areIn(`${within} ${name}`, words) &&
        SearchWords.isAnyIn(name, words) &&
        titles.get(project.id)?.some(({ title }) => title === project.name) !== true;
      return isFound ? [{ project, within }] : [];
    })
    .toSorted(
      (one, other) =>
        SearchWords.rankOf(one.project.name, query) - SearchWords.rankOf(other.project.name, query) ||
        other.project.touchedAt - one.project.touchedAt,
    )
    .slice(0, MOST_PROJECTS);
}

/**
 * Of `only` these projects, or of all, the threads whose titles are what is looked for, at least with one of the words:
 * the others may be in the names of what they are in. The best and the last used first.
 */
export function findTitles(
  projects: ReadonlyArray<Project.Project>,
  threads: ReadonlyArray<Thread.Thread>,
  query: string,
  only?: ReadonlyArray<Project.ProjectId>,
): ReadonlyArray<Thread.Thread> {
  const words = SearchWords.of(query);
  if (words.length === 0) {
    return [];
  }
  const known = byId(projects);
  const found = threads
    .filter(
      ({ projectId, title }) =>
        only?.includes(projectId) !== false &&
        SearchWords.isAnyIn(title, words) &&
        SearchWords.areIn(`${fullName(known, projectId)} ${title}`, words),
    )
    .toSorted((one, other) => other.updatedAt - one.updatedAt);
  return SearchWords.byRank(found, query, ({ title }) => title).slice(0, MOST_TITLES);
}

/** A row of the results that can be chosen: a thread, or something in it. */
export interface Result {
  readonly thread: Thread.Thread;
  readonly found: FoundThread;
  /** None for the thread itself. */
  readonly hit: FoundThread["hits"][number] | undefined;
}

/** Those in the order they are listed. A thread that was deleted meanwhile is left out. */
export const resultsOf = (
  threads: ReadonlyArray<Thread.Thread>,
  { threads: all }: Pick<Found, "threads">,
): ReadonlyArray<Result> =>
  all.flatMap((found) => {
    const thread = threadIndex(threads).byId.get(found.threadId);
    return thread === undefined
      ? []
      : [{ thread, found, hit: undefined }, ...found.hits.map((hit) => ({ thread, found, hit }))];
  });

export const keyOfPlace = (place: ItemPlace): string =>
  `${place._tag} ${place.position} ${place._tag === "Call" ? place.callId : ""}`;
