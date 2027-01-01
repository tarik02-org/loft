import { holdingBy } from "@loft/database/holding";
import { refusedAsSecond, refusedByOthers } from "@loft/database/testing/refused";
import type { AttachmentId } from "@loft/domain/Attachment";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import { StorageId, StoragePlace } from "@loft/domain/Storage";
import type { Unmoved } from "@loft/domain/Storage";
import type { ProviderId } from "@loft/domain/Template";
import type { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { sizeOf } from "../environments/MachineArchive.ts";
import type { EnvironmentInMemory, MachineInMemory } from "../environments/MachineStoreTest.ts";
import type { MachineWait } from "../environments/MachineStore.ts";
import type { MakingRoom } from "../environments/MakingRoom.ts";
import type { AttachmentCall, Held, StoredAttachment } from "../files/AttachmentStore.ts";
import type { FileRow } from "../files/StoredFilesLive.ts";
import type { StoredFileId } from "../files/StoredFiles.ts";
import type { UploadRow } from "../files/UploadStore.ts";
import { RUN_HELD, StorageStore } from "./StorageStore.ts";
import type { Left, StorageRow } from "./StorageStore.ts";

interface StorageInMemory extends Omit<StorageRow, "copies" | "count" | "size"> {
  readonly run: string | null;
  readonly holder: string | null;
  readonly heldUntil: number | null;
}
export interface FileInMemory extends FileRow {
  readonly fingerprint: string | null;
  readonly usedAt: number;
}
export interface AttachmentInMemory extends Omit<StoredAttachment, "held"> {
  readonly fileId: StoredFileId | null;
  readonly link: Omit<Extract<Held, { _tag: "Link" }>, "_tag"> | null;
  readonly by: AttachmentCall | undefined;
  /** Other projects that have it too. */
  readonly alsoIn?: ReadonlyArray<ProjectId>;
  /** The conversation that it is in, where a test says so. */
  readonly thread?: { readonly id: ThreadId; readonly title: string };
  readonly createdAt: number;
  readonly keptAt: number | null;
  /** Tells which of two is newer that came at the same moment. */
  readonly nth: number;
}
/** One of which only this is said. */
export const newAttachment = ({
  id,
  name,
  fileId,
}: Pick<AttachmentInMemory, "id" | "name" | "fileId">): AttachmentInMemory => ({
  id,
  name,
  mimeType: "text/plain",
  size: 1,
  projectId: null,
  seenOn: null,
  fileId,
  link: null,
  by: undefined,
  createdAt: 0,
  keptAt: null,
  nth: 0,
});

/** All that is in storages, and what refers to it: their stores count the rows of each other. */
export interface StoredRows {
  readonly storages: Map<StorageId, StorageInMemory>;
  readonly files: Map<StoredFileId, FileInMemory>;
  readonly attachments: Map<AttachmentId, AttachmentInMemory>;
  /** The images that calls showed to their agents. */
  readonly seen: Array<AttachmentCall & { readonly id: AttachmentId; readonly nth: number }>;
  /** What people have written and not sent, in which IDs of attachments are. */
  readonly texts: Array<string>;
  readonly pinned: Set<ProjectId>;
  readonly uploads: Map<AttachmentId, UploadRow & { readonly usedAt: number }>;
  readonly environments: Map<EnvironmentId, EnvironmentInMemory>;
  readonly machines: Map<EnvironmentId, MachineInMemory>;
  readonly machineWaits: Map<ThreadId, MachineWait>;
  readonly makingRoom: Map<ProviderId, MakingRoom>;
}

const NOT_MOVING = { movesTo: null, moveSize: 0, moveProblem: null, unmoved: [] };
const storageOf = (id: StorageId, { name, place }: Pick<StorageRow, "name" | "place">, takesNew: boolean) => ({
  ...NOT_MOVING,
  id,
  name,
  place,
  takesNew,
  run: null,
  holder: null,
  heldUntil: null,
});

/** With the folder of the server, as each database begins. */
export const makeStoredRows = (): StoredRows => {
  const id = StorageId.make(crypto.randomUUID());
  return {
    storages: new Map([[id, storageOf(id, { name: "Loft's server", place: { _tag: "Folder" } }, true)]]),
    files: new Map(),
    attachments: new Map(),
    seen: [],
    texts: [],
    pinned: new Set(),
    uploads: new Map(),
    environments: new Map(),
    machines: new Map(),
    machineWaits: new Map(),
    makingRoom: new Map(),
  };
};

/** Changes one that is there and as it is said, and answers whether it was. */
export const changeIn = <Id, Row>(rows: Map<Id, Row>, id: Id, isSo: (row: Row) => boolean, to: Partial<Row>) => {
  const row = rows.get(id);
  if (row === undefined || !isSo(row)) {
    return false;
  }
  rows.set(id, { ...row, ...to });
  return true;
};
const always = () => true;

/** Whether all that is in one goes to the other now. */
export const isGoing = ({ storages }: StoredRows, from: StorageId, to: StorageId | null): boolean => {
  const row = storages.get(from);
  return to !== null && row?.movesTo === to && row.moveProblem === null;
};
/** The same for a run that is not over. */
export const isRunning = (
  rows: StoredRows,
  { from, to, run }: { readonly from: StorageId; readonly to: StorageId; readonly run: string },
  now: number,
): boolean => {
  const row = rows.storages.get(from);
  return isGoing(rows, from, to) && row?.run === run && (row.heldUntil ?? 0) > now;
};

const placeJson = Schema.fromJsonString(StoragePlace);
const [encodePlace, decodePlace] = [Schema.encodeSync(placeJson), Schema.decodeSync(placeJson)];
const held = Duration.toMillis(RUN_HELD);

/** `StorageStore` over rows in memory. Each layer of it is a server of its own: one of them holds a row. */
export const storageStoreTest = (rows: StoredRows) =>
  Layer.sync(StorageStore, () => {
    const { storages, files, attachments, environments, machines } = rows;
    const me = crypto.randomUUID();
    const archives = () => [...machines.values()].flatMap(({ archive }) => (archive === null ? [] : [archive]));
    const sizeIn = (id: StorageId) => {
      const all = [
        ...[...files.values()].filter(({ storage }) => storage === id).map(({ size }) => size),
        ...archives()
          .filter(({ storage }) => storage === id)
          .map(sizeOf),
      ];
      return { count: all.length, size: all.reduce((sum, size) => sum + size, 0) };
    };
    const shown = ({ run: _run, holder: _holder, heldUntil: _heldUntil, ...row }: StorageInMemory): StorageRow => ({
      ...row,
      ...sizeIn(row.id),
      copies:
        [...files.values()].filter(({ alsoIn }) => alsoIn === row.id).length +
        archives().filter(({ alsoIn }) => alsoIn === row.id).length,
    });
    const change = (id: StorageId, isSo: (row: StorageInMemory) => boolean, to: Partial<StorageInMemory>) =>
      Effect.sync(() => changeIn(storages, id, isSo, to));
    const hold = (id: StorageId, isSo: (row: StorageInMemory, now: number) => boolean, more = {}) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) =>
        change(id, (row) => isSo(row, now), { ...more, heldUntil: now + held }),
      );
    const nameOf = (one: Left): ReadonlyArray<Unmoved> => {
      if (one._tag === "Archive") {
        const environment = environments.get(one.id);
        return environment === undefined ? [] : [{ _tag: "Archive", environmentId: one.id, name: environment.name }];
      }
      return [...attachments.values()]
        .filter(({ fileId }) => fileId === one.id)
        .map(({ name, thread = null }) => ({ _tag: "File", name, thread }));
    };

    return {
      all: Effect.sync(() =>
        [...storages.values()].map(shown).toSorted((one, other) => (one.place._tag < other.place._tag ? -1 : 1)),
      ),
      get: (id) =>
        Effect.sync(() => {
          const row = storages.get(id);
          return row && { name: row.name, place: row.place };
        }),
      places: Effect.sync(() => [...storages.values()].map(({ place }) => place)),
      fresh: Effect.suspend(() =>
        Effect.map(
          Effect.orDie(Effect.fromNullishOr([...storages.values()].find(({ takesNew }) => takesNew))),
          ({ id }) => id,
        ),
      ),
      add: Effect.fnUntraced(function* ({ name, place }, newId) {
        const id = StorageId.make(newId ?? crypto.randomUUID());
        if (storages.has(id)) {
          return yield* refusedAsSecond;
        }
        storages.set(id, storageOf(id, { name, place: decodePlace(encodePlace(place)) }, false));
        return id;
      }),
      change: (id, { name, place }) =>
        Effect.asVoid(change(id, always, { name, place: decodePlace(encodePlace(place)) })),
      use: (id) =>
        Effect.sync(() => {
          for (const other of storages.keys()) {
            changeIn(storages, other, always, { takesNew: other === id });
          }
        }),
      remove: Effect.fnUntraced(function* (id) {
        if (sizeIn(id).count > 0 || [...storages.values()].some(({ movesTo }) => movesTo === id)) {
          return yield* refusedByOthers;
        }
        for (const [fileId, { alsoIn }] of files) {
          changeIn(files, fileId, () => alsoIn === id, { alsoIn: null });
        }
        for (const [machineId, { archive }] of machines) {
          if (archive !== null && archive.alsoIn === id) {
            const { alsoIn: _alsoIn, ...rest } = archive;
            changeIn(machines, machineId, always, { archive: rest });
          }
        }
        storages.delete(id);
        return undefined;
      }),
      move: Effect.fnUntraced(function* (id, to) {
        const row = storages.get(id);
        if (row === undefined) {
          return undefined;
        }
        if (!storages.has(to) || id === to) {
          return yield* refusedByOthers;
        }
        const moveSize = row.movesTo === to ? row.moveSize : sizeIn(id).size;
        return yield* Effect.asVoid(change(id, always, { ...NOT_MOVING, movesTo: to, moveSize }));
      }),
      stop: (id) => Effect.asVoid(change(id, always, { movesTo: null, moveProblem: null, unmoved: [] })),
      finish: ({ from, run }) => Effect.asVoid(change(from, (row) => row.run === run, { movesTo: null })),
      halt: ({ from, run }, moveProblem, unmoved) =>
        Effect.asVoid(change(from, (row) => row.run === run && row.movesTo !== null, { moveProblem, unmoved })),
      whileHolding: holdingBy({
        take: (id) =>
          hold(
            StorageId.make(id),
            ({ holder, heldUntil }, now) => holder === me || holder === null || (heldUntil ?? now) < now,
            { holder: me },
          ),
        leave: (id) => change(StorageId.make(id), ({ holder }) => holder === me, { holder: null, heldUntil: null }),
      }).whileHolding,
      begin: (from, to) =>
        Effect.map(
          change(from, () => isGoing(rows, from, to), { run: crypto.randomUUID() }),
          (isBegun) => {
            const run = storages.get(from)?.run ?? null;
            return isBegun && run !== null ? { from, to, run } : undefined;
          },
        ),
      renew: (run) => hold(run.from, (_row, now) => isRunning(rows, run, now)),
      stir: () => Effect.void,
      moving: Effect.sync(() =>
        [...storages.values()].flatMap(({ id, movesTo, moveProblem }) =>
          movesTo === null || moveProblem !== null ? [] : [{ id, to: movesTo }],
        ),
      ),
      isArchiving: Effect.map(Clock.currentTimeMillis, (now) =>
        [...machines.values()].some(
          ({ wanted, worker, workerUntil }) => wanted === "archived" && worker !== null && (workerUntil ?? now) > now,
        ),
      ),
      named: (left) => Effect.sync(() => left.flatMap(nameOf)),
    };
  });
