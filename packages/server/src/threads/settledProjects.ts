import type { Preset } from "@loft/domain/Preset";
import type { Project, ProjectId } from "@loft/domain/Project";
import type { Settings } from "@loft/domain/Settings";
import { countingOf, prepareSettlement } from "@loft/domain/settling";
import type { GoingThread } from "@loft/domain/settling";
import type { Outcome } from "@loft/domain/ProjectOutcome";
import type { Zone } from "@loft/domain/Zone";

interface Known {
  readonly projects: ReadonlyArray<Project>;
  readonly zones: ReadonlyArray<Zone>;
  readonly presets?: ReadonlyArray<Preset>;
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
  settlingProjects(known, now).settled;

export function settlingProjects(known: Known, now: number) {
  const { projects, threads, outcomes } = known;
  const ofProjects = Map.groupBy(threads, ({ projectId }) => projectId);
  const prepare = prepareSettlement(known, now);
  const plans = projects.map((project) => {
    const own = ofProjects.get(project.id) ?? [];
    const decide = prepare(project, {
      threads: own,
      count: own.length,
      lastWord: Math.max(...own.map(({ updatedAt }) => updatedAt)),
      hasLead: own.some(({ parentId, closedAt }) => parentId === null && closedAt === null),
      goesOn: project.snoozedUntil !== null || own.some(({ goesOn, isKeptOpen }) => goesOn || isKeptOpen),
      needsPerson: own.some(({ needsPerson }) => needsPerson),
    });
    return { project, decide };
  });
  const inside = Map.groupBy(plans, ({ project }) => project.parentId);
  const isApart = ({ pin, snoozedUntil }: Project) => pin !== null || (snoozedUntil ?? 0) > now;

  function settledBy(all: Known["outcomes"]) {
    const check = new Set<string>();
    const byOutcome = new Map<ProjectId, number>();
    let next = Infinity;
    const outcomesOf = Map.groupBy(all, ({ projectId }) => projectId);
    const seen = new Map<Project, boolean>();

    const isSettled = ({ project, decide }: (typeof plans)[number]): boolean => {
      const before = seen.get(project);
      if (before !== undefined) {
        return before;
      }
      const { id, snoozedUntil } = project;
      const within = inside.get(id) ?? [];
      const { settling, going } = decide(outcomesOf.get(id) ?? []);
      if (settling?._tag === "Held" && !going.goesOn && !going.isLeftOpen) {
        const holds = going.outcomes.filter((one) => one._tag === "NotYet");
        const names = holds.map((one) => one.uncheckedSandbox);
        if (names.every((name) => name !== undefined)) {
          for (const name of names) {
            check.add(name);
          }
        }
      }
      if (settling?._tag === "Leaving") {
        next = Math.min(next, settling.at);
      }
      const settled =
        (snoozedUntil ?? 0) <= now &&
        settling?._tag === "Settled" &&
        within.every((one) => isApart(one.project) || isSettled(one));
      if (settled && settling.by._tag === "Outcome") {
        byOutcome.set(id, Math.max(...going.outcomes.flatMap((one) => (one._tag === "Done" ? [one.at] : []))));
      }
      seen.set(project, settled);
      return settled;
    };
    const settled = new Set(plans.filter(isSettled).map(({ project }) => project.id));
    return { settled, check, byOutcome, next };
  }
  return settledBy(countingOf(outcomes, (alone) => settledBy(alone).settled));
}
