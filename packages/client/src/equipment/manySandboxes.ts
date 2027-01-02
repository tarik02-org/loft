import type { ChangeMany, Machine, ShownProvider } from "@loft/domain/Machine";
import type { Project, ProjectId } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import { byId, lineTo } from "@loft/domain/projectTree";
import type { Template } from "@loft/domain/Template";
import { foldersThatStay, templateUpdate } from "@loft/domain/templateUpdate";

import { canArchive, canUpdate, isAwake } from "#/equipment/machines.ts";
import type { Sandbox } from "#/equipment/sandboxes.ts";

// What can be done to several sandboxes at once, for which of them it makes sense, and what each loses by it.

export type ManyTo = ChangeMany["to"];

/** One that is there, with what is behind it. */
export interface Chosen extends Sandbox {
  readonly machine: Machine;
}
export const isThere = (sandbox: Sandbox): sandbox is Chosen => sandbox.machine !== undefined;

/** Whether this changes anything of one now. */
export function makesSense(to: ManyTo, { machine, hasChanged }: Chosen): boolean {
  const { wanted, kept, projectId, queued } = machine;
  if (wanted === "deleted" || (queued?.to === to && queued.refused === null)) {
    return false;
  }
  switch (to) {
    case "archived":
      return canArchive(machine);
    case "cold":
      return isAwake(machine);
    case "kept":
      return !kept;
    case "released":
      // Nothing else would hold one without a project.
      return kept && projectId !== null;
    case "renewed":
      return hasChanged && canUpdate(machine);
    case "deleted":
      return true;
  }
}

export const sandboxesText = (count: number): string => (count === 1 ? "1 sandbox" : `${count} sandboxes`);

/** What is done, on a button. */
export const MANY_NAMES: Readonly<Record<ManyTo, string>> = {
  archived: "Archive",
  cold: "Put to sleep",
  kept: "Keep for good",
  released: "No longer keep",
  renewed: "Update to the template",
  deleted: "Delete",
};

const HELD = {
  one: "one at a time, as the disk of {} is almost full",
  wait: "until there is more room on the disk of {}",
} as const;
/** Why those that wait for their turn may do so for long, if it is for the disk of a server. */
export function whyWaiting(
  waiting: ReadonlyArray<Sandbox>,
  providers: ReadonlyArray<Pick<ShownProvider, "id" | "name" | "queue">>,
): string | undefined {
  const reasons = providers.flatMap(({ id, name, queue }) => {
    const isHeld = waiting.some(
      ({ machine }) =>
        machine?.spec.provider === id &&
        machine.state === "cold" &&
        (machine.queued?.to === "archived" || machine.queued?.to === "renewed"),
    );
    return queue === undefined || !isHeld ? [] : [HELD[queue].replace("{}", () => name)];
  });
  return reasons.length === 0 ? undefined : reasons.join("; ");
}

/** What the disk of their servers has less of without them, and whether some do not say it. */
export function takenBy(sandboxes: ReadonlyArray<Sandbox>): { readonly bytes: number; readonly isAll: boolean } {
  const there = sandboxes.filter(({ machine }) => machine?.state === "hot" || machine?.state === "cold");
  return {
    bytes: there.reduce((sum, { machine }) => sum + (machine?.takes ?? 0), 0),
    isAll: there.every(({ machine }) => machine?.takes !== undefined),
  };
}

/** The folders that stay of one if the update to its template makes it anew; nothing if it does not. */
const staysOf = (
  { machine, template }: Chosen,
  templates: ReadonlyArray<Template>,
): ReadonlyArray<string> | undefined => {
  const now = templates.find(({ id }) => id === template?.id);
  const update = now === undefined ? undefined : templateUpdate(machine, now);
  return (machine.state === "hot" || machine.state === "cold") && update?.isAnew === true
    ? foldersThatStay(machine.spec, update.spec)
    : undefined;
};
/** Whether all of one but its folders is lost by the update to its template. */
export const isMadeAnew = (one: Chosen, templates: ReadonlyArray<Template>): boolean =>
  staysOf(one, templates) !== undefined;

/** Some of those that are chosen, and why somebody might not want it done to them. */
export interface Loss {
  readonly says: string;
  readonly of: ReadonlyArray<{ readonly id: string; readonly name: string; readonly detail: string }>;
}

const nameOf = ({ project, environment }: Chosen) =>
  project === undefined ? environment.name : `${project.name} · ${environment.name}`;

const counted = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}es`}`;
const workOf = ({ machine: { unsaved = [] } }: Chosen) =>
  unsaved
    .flatMap(({ path, hasChanges, unpushed }) =>
      unpushed !== null && (hasChanges || unpushed > 0) ? [{ path, hasChanges, unpushed }] : [],
    )
    .map(({ path, hasChanges, unpushed }) =>
      [
        path,
        [
          ...(hasChanges ? ["changes not committed"] : []),
          ...(unpushed > 0 ? [`${counted(unpushed, "branch")} not pushed`] : []),
        ].join(", "),
      ].join(": "),
    )
    .join("; ");

/** Projects in which an agent works or goes on by itself, with those that they are inside of. */
export function projectsAtWork(
  projects: ReadonlyArray<Pick<Project, "id" | "parentId">>,
  threads: ReadonlyArray<Pick<Thread, "id" | "projectId" | "state">>,
  waits: ReadonlyArray<{ readonly threadId: Thread["id"]; readonly waits: ReadonlyArray<WaitsFor> }>,
): ReadonlySet<ProjectId> {
  const waiting = new Set(waits.flatMap(({ threadId, waits: all }) => (all.length > 0 ? [threadId] : [])));
  const known = byId(projects);
  return new Set(
    threads
      .filter(({ id, state }) => state === "running" || waiting.has(id))
      .flatMap(({ projectId }) => lineTo(known, projectId).map(({ id }) => id)),
  );
}

/** Where git did not say what is there. */
const unreadIn = ({ machine: { unsaved = [] } }: Chosen) =>
  unsaved.flatMap(({ path, unpushed }) => (unpushed === null ? [path] : [])).join(", ");
const localIn = ({ machine: { unsaved = [] } }: Chosen) =>
  unsaved.flatMap(({ path, hasNoRemote }) => (hasNoRemote ? [path] : [])).join(", ");
/** Whether something is there that nobody has looked at, or not at all of it. */
const isUnknown = (one: Chosen) =>
  ["hot", "cold", "archived"].includes(one.machine.state) &&
  (one.machine.unsaved === undefined || unreadIn(one) !== "");

interface Known {
  /** Those in which an agent works, or goes on by itself. */
  readonly atWork: ReadonlySet<ProjectId>;
  readonly templates: ReadonlyArray<Template>;
}

/** What is to be known of these before it is done to them, what cannot be had back first. */
export function lossesOf(
  to: ManyTo,
  sandboxes: ReadonlyArray<Chosen>,
  { atWork, templates }: Known,
): ReadonlyArray<Loss> {
  if (to === "kept" || to === "released") {
    return [];
  }
  const losing = to === "renewed" ? sandboxes.filter((one) => isMadeAnew(one, templates)) : sandboxes;
  const those = (
    says: string,
    of: ReadonlyArray<Chosen>,
    isSo: (one: Chosen) => boolean,
    detail: (one: Chosen) => string = () => "",
  ): Loss => ({
    says,
    of: of.filter(isSo).map((one) => ({ id: one.environment.id, name: nameOf(one), detail: detail(one) })),
  });
  const losses = [
    ...(to === "renewed"
      ? [
          those(
            "Made anew, and only these folders of them stay",
            losing,
            () => true,
            (one) => (staysOf(one, templates) ?? []).join(", "),
          ),
        ]
      : []),
    ...(to === "cold"
      ? []
      : [
          those("With work that isn't committed or pushed", losing, (one) => workOf(one) !== "", workOf),
          ...(to === "deleted"
            ? [those("With repositories that have no remote", losing, (one) => localIn(one) !== "", localIn)]
            : []),
          // Those that are awake are named by that.
          those(
            "Loft doesn't know if they have work that isn't pushed",
            losing,
            (one) => isUnknown(one) && !isAwake(one.machine),
            unreadIn,
          ),
        ]),
    ...(to === "deleted" ? [those("You keep them for good", sandboxes, ({ machine }) => machine.kept)] : []),
    those("Their projects are at work", sandboxes, ({ machine }) =>
      machine.projectId === null ? false : atWork.has(machine.projectId),
    ),
    those(
      to === "cold"
        ? "Programs in them stop"
        : "Awake now: programs in them stop, and Loft hasn't looked for work that isn't pushed",
      losing,
      ({ machine }) => isAwake(machine) && !(to === "cold" && machine.keepsPrograms),
    ),
  ];
  return losses.filter(({ of }) => of.length > 0);
}

/** What it means for all of them. */
export function meaningOf(to: ManyTo, sandboxes: ReadonlyArray<Chosen>): string {
  switch (to) {
    case "archived": {
      const [folders, ...others] = new Set(sandboxes.map(({ machine }) => machine.spec.folders.join(", ")));
      return `${others.length === 0 ? `Only ${folders} is kept of each` : "Only the folders of its template are kept of each"}. Everything else in them is deleted. You can wake them again.`;
    }
    case "cold":
      return "They wake again with the next command.";
    case "kept":
      return "They stay after their threads and projects are deleted, and are never deleted automatically.";
    case "released":
      return "They are deleted with their projects, or once they have been archived for the time in Settings.";
    case "renewed":
      return "What you changed of a single one stays. Some may have to restart, and programs in them stop then.";
    case "deleted":
      return "Everything in them and their archives will be deleted, and running programs stop. This can't be undone. Files in threads that exist only there can no longer be opened.";
  }
}
