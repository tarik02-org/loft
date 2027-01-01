import type { Environment, EnvironmentId } from "@loft/domain/Environment";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { changeIn, isGoing } from "../blobs/StorageStoreTest.ts";
import type { StoredRows } from "../blobs/StorageStoreTest.ts";
import { MachineStore, machineCallKey as key } from "./MachineStore.ts";
import type { AddMachine, Creation, MachineCall, MachineChange, MachineRecord, MachineWait } from "./MachineStore.ts";

export interface MachineInMemory extends Omit<MachineRecord, "name" | "zones"> {
  readonly by: MachineCall | undefined;
  readonly worker: string | null;
  readonly workerUntil: number | null;
}
/** What a machine is of. That of one that was deleted stays, and is only `isRetired`. */
export interface EnvironmentInMemory extends Environment {
  readonly isRetired?: boolean;
}

export const newMachine = ({ id, spec, projectId, kept, by }: AddMachine, now: number): MachineInMemory => ({
  id,
  spec,
  fromTemplate: spec,
  renewing: null,
  projectId,
  kept,
  by,
  ref: null,
  state: "requested",
  wanted: "hot",
  leaving: null,
  keepsPrograms: false,
  since: now,
  lastActiveAt: now,
  heldUntil: null,
  awaySince: null,
  problem: null,
  attempts: 0,
  tryAt: null,
  archive: null,
  archivedEarly: false,
  checkouts: null,
  queued: null,
  askedBy: null,
  worker: null,
  workerUntil: null,
});

const written = ({ since, lastActiveAt, ...change }: MachineChange, now: number): Partial<MachineInMemory> => ({
  ...change,
  ...(since === undefined ? {} : { since: now }),
  ...(lastActiveAt === undefined ? {} : { lastActiveAt: now }),
});

/** `MachineStore` over rows in memory. */
export const machineStoreTest = (rows: StoredRows) =>
  Layer.sync(MachineStore, () => {
    const { environments, machines, machineWaits, makingRoom } = rows;
    const creations = new Map<string, Creation & MachineWait>();
    const shown = ({ by: _by, worker: _worker, workerUntil: _workerUntil, ...machine }: MachineInMemory) => {
      const { name = "", zones = NO_ZONE } = environments.get(machine.id) ?? {};
      return { ...machine, name, zones } satisfies MachineRecord;
    };
    const all = () => [...machines.values()].map(shown);
    const idsOf = (isSo: (machine: MachineInMemory) => boolean) =>
      Effect.sync(() => [...machines.values()].filter(isSo).map(({ id }) => id));
    const change = (id: EnvironmentId, isSo: (machine: MachineInMemory) => boolean, to: Partial<MachineInMemory>) =>
      changeIn(machines, id, isSo, to);

    return {
      all: Effect.sync(all),
      alive: Effect.sync(() => all().filter(({ state }) => state !== "deleted")),
      get: (id) =>
        Effect.sync(() => {
          const machine = machines.get(id);
          return machine === undefined ? undefined : shown(machine);
        }),
      change: (id, decide) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          const machine = machines.get(id);
          const decided = machine === undefined || machine.state === "deleted" ? undefined : decide(shown(machine));
          if (decided !== undefined) {
            change(id, () => true, written(decided, now));
          }
          return decided;
        }),
      add: (machine) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          machines.set(machine.id, newMachine(machine, now));
        }),
      madeBy: ({ threadId, callId }) =>
        Effect.map(
          idsOf(({ by }) => by?.threadId === threadId && by.callId === callId),
          ([id]) => id,
        ),
      hadDeleted: (projectId, name) =>
        Effect.sync(() =>
          all().some((one) => one.projectId === projectId && one.name === name && one.state === "deleted"),
        ),
      lockCount: Effect.void,
      notePresent: (providers) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          for (const { id, spec, state, awaySince, since, lastActiveAt } of machines.values()) {
            const isThere = providers.includes(spec.provider);
            if (!isThere && awaySince === null && state !== "deleted") {
              change(id, () => true, { awaySince: now });
            } else if (isThere && awaySince !== null) {
              const away = now - awaySince;
              change(id, () => true, {
                since: since + away,
                lastActiveAt: Math.min(now, lastActiveAt + away),
                awaySince: null,
              });
            }
          }
        }),
      creation: (by) => Effect.sync(() => creations.get(key(by))),
      queueCreation: (by, request, projectId) =>
        Effect.map(Clock.currentTimeMillis, (since) => {
          if (!creations.has(key(by))) {
            creations.set(key(by), {
              ...by,
              ...request,
              projectId,
              since,
              environmentId: null,
              ceiling: null,
              toldAt: null,
            });
          }
        }),
      endCreation: (by) => Effect.sync(() => void creations.delete(key(by))),
      waits: Effect.sync(() =>
        [
          ...machineWaits.values(),
          ...[...creations.values()].filter(
            (c) => ![...machines.values()].some(({ by }) => by?.threadId === c.threadId && by.callId === c.callId),
          ),
        ].toSorted((one, other) => one.since - other.since || (one.threadId < other.threadId ? -1 : 1)),
      ),
      wait: (wait) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          const { since = now } = machineWaits.get(wait.threadId) ?? {};
          machineWaits.set(wait.threadId, { ...wait, since, toldAt: null });
        }),
      noteTold: (id) =>
        Effect.map(Clock.currentTimeMillis, (toldAt) => {
          changeIn(machineWaits, id, () => true, { toldAt });
        }),
      endWait: (id) => Effect.sync(() => void machineWaits.delete(id)),
      rooms: Effect.sync(() => [...makingRoom.values()]),
      changeRoom: (provider, decide) =>
        Effect.sync(() => {
          const room = decide(makingRoom.get(provider));
          if (room !== undefined) {
            makingRoom.set(provider, room);
          }
        }),
      archivedIn: (storage) => idsOf(({ archive }) => archive?.storage === storage),
      archivesStrewn: idsOf(
        ({ archive }) => archive?.alsoIn !== undefined && !isGoing(rows, archive.storage, archive.alsoIn),
      ),
      claim: (id, worker, seconds) =>
        Effect.map(Clock.currentTimeMillis, (now) =>
          change(id, (one) => one.worker === worker || one.worker === null || (one.workerUntil ?? now) < now, {
            worker,
            workerUntil: now + seconds * 1000,
          }),
        ),
      release: (id, worker) =>
        Effect.sync(() => {
          change(id, (one) => one.worker === worker, { worker: null });
        }),
    };
  });
