import type { Environment, EnvironmentId } from "@loft/domain/Environment";
import { ENV, inheritedIn, kindOf, refOf } from "@loft/domain/Equipment";
import type { EquipmentWord, WordsOfThread } from "@loft/domain/Equipment";
import type { Project } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import { isIn } from "@loft/domain/Zones";

type Named = Pick<Environment, "id" | "name">;
type Equipped = Pick<Project, "environmentIds" | "equipment">;

interface Known {
  readonly threads: ReadonlyArray<Thread>;
  readonly projects: ReadonlyArray<Project>;
  readonly environments: ReadonlyArray<Pick<Environment, "id" | "name" | "zones">>;
}

/** A thread, then all that its work was begun from, the nearest first. */
const workFrom = (thread: Thread, threads: ReadonlyArray<Thread>): ReadonlyArray<Thread> => {
  const from = (thread.parent ?? thread.startedBy)?.threadId;
  const above = from === undefined ? undefined : threads.find(({ id }) => id === from);
  return [thread, ...(above === undefined ? [] : workFrom(above, threads))];
};

/**
 * What is said for a thread alone, or for the one that a subagent works for, with what it has from those that it was
 * begun from. The server counts it so too: `equipped.ts`.
 */
export function wordsOf(thread: Thread, { threads, projects, environments }: Known): ReadonlyArray<EquipmentWord> {
  const projectOf = ({ projectId }: Thread) => projects.find(({ id }) => id === projectId);
  const [own, ...above] = workFrom(thread, threads)
    .filter(({ parent }) => parent === null)
    .map((one): WordsOfThread => {
      const { equipment = [], environmentIds = [] } = projectOf(one) ?? {};
      const attached = environments
        .filter(({ id }) => environmentIds.includes(id))
        .map(({ name }): EquipmentWord => ({ ref: refOf(ENV, name), isHere: true, by: "person" }));
      return { projectId: one.projectId, words: one.equipment ?? [], ofProject: [...equipment, ...attached] };
    });
  if (own === undefined) {
    return thread.equipment ?? [];
  }
  const zoneId = projectOf(thread)?.zoneId;
  const strange = new Set<string>(
    environments
      .filter(({ zones }) => zoneId === undefined || !isIn(zones, zoneId))
      .map(({ name }) => refOf(ENV, name)),
  );
  return [...own.words, ...inheritedIn(own, above).filter(({ ref }) => !strange.has(ref))];
}

/** A project as one has it for whom this is said beside: what is said nearer comes first. */
export function withWords<Of extends Equipped>(
  project: Of,
  words: ReadonlyArray<EquipmentWord>,
  environments: ReadonlyArray<Named>,
): Of {
  if (words.length === 0) {
    return project;
  }
  const said = new Map(words.map((word) => [word.ref, word]));
  const wordOn = ({ name }: Named) => said.get(refOf(ENV, name));
  return {
    ...project,
    environmentIds: [
      ...project.environmentIds.filter((id) => {
        const environment = environments.find((one) => one.id === id);
        return environment === undefined || wordOn(environment)?.isHere !== false;
      }),
      ...environments
        .filter((one) => wordOn(one)?.isHere === true && !project.environmentIds.includes(one.id))
        .map(({ id }) => id),
    ],
    equipment: [...words, ...project.equipment.filter(({ ref }) => !said.has(ref))],
  };
}

/** The environments of a project with those that only one of its threads has: its files and changes are for all of them. */
export const allEnvironmentIds = (project: Project, known: Known): ReadonlyArray<EnvironmentId> =>
  withWords(
    project,
    known.threads
      // A subagent has what the one has that it works for.
      .filter(({ projectId, parent }) => projectId === project.id && parent === null)
      .flatMap((thread) => wordsOf(thread, known).filter(({ ref, isHere }) => isHere && kindOf(ref) === ENV)),
    known.environments,
  ).environmentIds;
