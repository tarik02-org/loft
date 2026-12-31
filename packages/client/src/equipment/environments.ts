import type { Environment, EnvironmentId } from "@loft/domain/Environment";
import type { Computer } from "@loft/domain/Computer";
import type { Machine } from "@loft/domain/Machine";

import { isAwake } from "#/equipment/machines.ts";

// What an environment is to the app, whatever kind it is. Another kind has its say here, and nowhere else.

/** Whether it can be asked for something now. One that has neither is a server, and is taken to be there. */
export const canAsk = (machine: Machine | undefined, computer?: Computer): boolean =>
  (machine === undefined || isAwake(machine)) &&
  (computer === undefined || (computer.state === "Connected" && computer.paused === null));

interface Lists {
  readonly environments: ReadonlyArray<Pick<Environment, "id" | "name" | "folder" | "isTurnedOff">>;
  readonly machines: ReadonlyArray<Machine>;
  readonly computers: ReadonlyArray<Computer>;
}

export interface KnownEnvironment {
  readonly id: EnvironmentId;
  readonly name: string;
  /** Where commands begin there, where it says so and no project does. */
  readonly folder: string | undefined;
  /** Of one that Loft made. */
  readonly machine: Machine | undefined;
  /** Of somebody's own. */
  readonly computer: Computer | undefined;
  /** Nothing may reach it: a person has turned it off, or whoever deploys Loft has. */
  readonly isTurnedOff: boolean;
  /** Whether a look at what is in it needs nobody to wake it. */
  readonly canBeAsked: boolean;
}

/** What is known of an environment; one that was just removed may still be spoken of. */
export function environmentIn({ environments, machines, computers }: Lists, id: EnvironmentId): KnownEnvironment {
  const environment = environments.find((one) => one.id === id);
  const machine = machines.find(({ environmentId }) => environmentId === id);
  const computer = computers.find(({ environmentId }) => environmentId === id);
  const isTurnedOff = environment?.isTurnedOff === true;
  return {
    id,
    name: environment?.name ?? "A deleted environment",
    folder: environment?.folder,
    machine,
    computer,
    isTurnedOff,
    canBeAsked: !isTurnedOff && canAsk(machine, computer),
  };
}

/** Those that a project has, in the order in which all are listed. */
export const attachedIn = <One extends Pick<Environment, "id">>(
  environments: ReadonlyArray<One>,
  ids: ReadonlyArray<EnvironmentId>,
): ReadonlyArray<One> => environments.filter(({ id }) => ids.includes(id));
