import { ask } from "@loft/database/Store";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { StorageId } from "@loft/domain/Storage";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";

import type { BlobProblem } from "@loft/plugin/server/StorageKinds";
import { makeCopying } from "../blobs/copyBlobs.ts";
import { StorageStore } from "../blobs/StorageStore.ts";
import type { MoveRun } from "../blobs/StorageStore.ts";
import type { Archive } from "../environments/MachineArchive.ts";
import { MachineRecords } from "../environments/MachineRecords.ts";
import { MachineStore } from "../environments/MachineStore.ts";
import { namesOf } from "./archive.ts";
import { makeMachineClaims } from "./machineClaims.ts";

const withoutAlso = ({ alsoIn: _alsoIn, ...archive }: Archive): Archive => archive;

/** Brings archives of machines from one storage to another, while nobody works on the machine. */
export const makeArchiveMoves = Effect.fn("makeArchiveMoves")(function* () {
  const records = yield* MachineRecords;
  const store = yield* MachineStore;
  const storages = yield* StorageStore;
  const claims = yield* makeMachineClaims();
  const { copy, remove, removeOrLeave } = yield* makeCopying();
  /** A claim keeps other servers away, and not another round of this one. */
  const turns = yield* Semaphore.make(1);

  /** Does this with the archive of a machine as it is now, while no server reads or writes it. Nothing if one does. */
  const alone = Effect.fnUntraced(function* <A>(
    id: EnvironmentId,
    use: (archive: Archive | null) => Effect.Effect<A, BlobProblem>,
  ) {
    const found: Array<A> = [];
    yield* turns.withPermit(
      claims.whileOurs(
        id,
        Effect.gen(function* () {
          found.push(yield* use((yield* records.get(id))?.archive ?? null));
        }),
      ),
    );
    return found[0];
  });
  const write = (id: EnvironmentId, archive: Archive) =>
    records.change(id, (now) => (now.archive?.id === archive.id ? { archive } : undefined));
  /** Takes away what it has in another storage than its own, unless it is on its way `to` there. */
  const gather = (id: EnvironmentId, to?: StorageId, take: typeof remove = remove) =>
    alone(
      id,
      Effect.fnUntraced(function* (archive) {
        if (archive?.alsoIn !== undefined && archive.alsoIn !== to) {
          yield* take(namesOf(id, archive), archive.alsoIn);
          yield* write(id, withoutAlso(archive));
        }
      }),
    );

  return {
    archivedIn: (storage: StorageId) => ask(store.archivedIn(storage)),
    /** The name of a blob that has to be there; nothing if no archive is. */
    someIn: Effect.fnUntraced(function* (storage: StorageId) {
      const [id] = yield* ask(store.archivedIn(storage));
      const archive = id === undefined ? null : ((yield* records.get(id))?.archive ?? null);
      return id === undefined || archive === null ? undefined : namesOf(id, archive)[0];
    }),
    /** Answers whether it is not in this storage any more. */
    move: Effect.fn("ArchiveMoves.move")(function* (
      id: EnvironmentId,
      run: MoveRun,
      isSamePlace: boolean,
    ): Effect.fn.Return<boolean, BlobProblem> {
      const { from, to } = run;
      const archive = (yield* records.get(id))?.archive ?? null;
      if (archive === null || archive.storage !== from) {
        return true;
      }
      const names = namesOf(id, archive);
      const isOf = (now: Archive | null): now is Archive => now?.id === archive.id && now.storage === from;
      /** Writes it anew if it may still be moved, and by this run. */
      const change = (isStill: (now: Archive) => boolean, into: (now: Archive) => Archive) =>
        Effect.fnUntraced(function* (now: Archive | null) {
          const isSo = isOf(now) && isStill(now) && (yield* ask(storages.renew(run)));
          if (isSo) {
            yield* write(id, into(now));
          }
          return isSo;
        });
      if (isSamePlace) {
        return (
          (yield* alone(
            id,
            change(
              () => true,
              (now) => ({ ...now, storage: to }),
            ),
          )) === true
        );
      }
      // Before anything is there, so that a server that stops now knows of it. Whoever works on the machine is not waited
      // for with all of it copied in vain. A third one with a copy may be gone for good.
      yield* gather(id, to, removeOrLeave);
      const isMarked = yield* alone(
        id,
        change(
          ({ alsoIn }) => alsoIn === undefined || alsoIn === to,
          (now) => ({ ...now, alsoIn: to }),
        ),
      );
      if (isMarked !== true) {
        return false;
      }
      // What came of it stays there if this fails: whoever moves it next writes over it, or `tidy` takes it away.
      if (!(yield* copy(names, run))) {
        return false;
      }
      const isMoved = yield* alone(
        id,
        change(
          // Without the mark somebody has taken away what was there.
          ({ alsoIn }) => alsoIn === to,
          (now) => ({ ...now, storage: to, alsoIn: from }),
        ),
      );
      if (isMoved === true) {
        yield* gather(id);
        return true;
      }
      if ((yield* records.get(id))?.archive?.id !== archive.id) {
        // There is another one by now, and nobody can know of these any more.
        yield* remove(names, to);
      }
      return false;
    }),
    /** Takes copies away that a server left behind. */
    tidy: Effect.gen(function* () {
      for (const id of yield* ask(store.archivesStrewn)) {
        yield* Effect.ignore(gather(id), { log: "Warn", message: "Copies of an archive were not removed" });
      }
    }),
  };
});
