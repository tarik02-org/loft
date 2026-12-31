import type { Project, ProjectId } from "@loft/domain/Project";
import { byId, lineTo } from "@loft/domain/projectTree";
import { layersOf, resolve } from "@loft/domain/Settings";
import type { Settings } from "@loft/domain/Settings";
import {
  SETTLE_AFTER_DAYS,
  countingOf,
  doneByThreads,
  hoursAfterDone,
  isUnused,
  settlingOf,
  settlingOfThreads,
} from "@loft/domain/settling";
import type { GoingThread } from "@loft/domain/settling";
import type { Outcome } from "@loft/domain/ProjectOutcome";
import type { Zone } from "@loft/domain/Zone";

interface Known {
  readonly projects: ReadonlyArray<Project>;
  readonly zones: ReadonlyArray<Zone>;
  readonly settings: Settings;
  readonly threads: ReadonlyArray<
    GoingThread & {
      readonly projectId: ProjectId;
      /** Whether it goes on only once a person has answered. */
      readonly needsPerson: boolean;
    }
  >;
  readonly outcomes: ReadonlyArray<Outcome>;
}

/** Those that a person is done with, with all inside of them, as `sectionsOf` in the app has them. */
export const settledProjects = (known: Known, now: number): ReadonlySet<ProjectId> =>
  settledBy(
    { ...known, outcomes: countingOf(known.outcomes, (outcomes) => settledBy({ ...known, outcomes }, now)) },
    now,
  );

function settledBy({ projects, zones, settings, threads, outcomes }: Known, now: number): ReadonlySet<ProjectId> {
  const known = byId(projects);
  const inside = Map.groupBy(projects, ({ parentId }) => parentId);
  const ofProjects = Map.groupBy(threads, ({ projectId }) => projectId);
  const outcomesOf = Map.groupBy(outcomes, ({ projectId }) => projectId);
  /** They have a place of their own in the list. */
  const isApart = ({ pin, snoozedUntil }: Project) => pin !== null || (snoozedUntil ?? 0) > now;
  const isSettled = (project: Project): boolean => {
    const { id, zoneId, snoozedUntil, touchedAt } = project;
    const own = ofProjects.get(id) ?? [];
    const within = inside.get(id) ?? [];
    const zone = zones.find((one) => one.id === zoneId);
    const said = resolve(layersOf(settings, zone, lineTo(known, id)));
    const by = {
      days: said.settleAfterDays?.value ?? SETTLE_AFTER_DAYS,
      hoursAfterDone: hoursAfterDone(said),
      outcomes: outcomesOf.get(id) ?? [],
    };
    const ofThreads = settlingOfThreads(own, by, now);
    const isOpen = (thread: GoingThread) => ofThreads.get(thread.id)?._tag !== "Settled";
    const settling = settlingOf(
      project,
      {
        lastWord: Math.max(touchedAt, ...own.map(({ updatedAt }) => updatedAt)),
        // One that was snoozed is back, and nobody has looked at it since.
        goesOn: snoozedUntil !== null || own.some(({ goesOn, isKeptOpen }) => goesOn || isKeptOpen),
        needsPerson: own.some(({ needsPerson }) => needsPerson),
        isLeftOpen: own.some((thread) => thread.asks || (thread.hasFailed && isOpen(thread))),
        isUnused: isUnused(project, { threads: own.length, inside: within.length }),
        days: by.days,
        hoursAfterDone: by.hoursAfterDone,
        outcomes: [...by.outcomes.filter(({ threadId }) => threadId === undefined), ...doneByThreads(id, own)],
      },
      now,
    );
    return (
      (snoozedUntil ?? 0) <= now &&
      settling?._tag === "Settled" &&
      within.every((one) => isApart(one) || isSettled(one))
    );
  };
  return new Set(projects.filter(isSettled).map(({ id }) => id));
}
