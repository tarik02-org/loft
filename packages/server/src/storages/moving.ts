import { passingOver, throughOutages } from "@loft/database/statements";
import { ask } from "@loft/database/Store";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { StorageId } from "@loft/domain/Storage";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";

import { Blobs } from "../blobs/Blobs.ts";
import type { BlobProblem } from "@loft/plugin/server/StorageKinds";
import { REMOVED_IN } from "../blobs/copyBlobs.ts";
import { StorageStore } from "../blobs/StorageStore.ts";
import type { Left, MoveRun } from "../blobs/StorageStore.ts";
import { StoredFileId, StoredFiles } from "../files/StoredFiles.ts";
import { makeArchiveMoves } from "../machines/archiveMoves.ts";

/** Files at once, each of which is in memory only in parts. */
const AT_ONCE = 3;
/** Until it is looked again for what another server began, and for what had to be left for later. */
const LOOKED_EVERY = Duration.seconds(10);
/** Those who watch are not told more often. */
const TOLD_EVERY = 1000;
/** A store may be away for a moment. */
const AGAIN = { times: 4, schedule: Schedule.exponential(Duration.millis(500)) };

/**
 * Moves all that is in a storage to another one, by one server at a time, for as long as the row of the storage says so.
 * A file on its way here, and an archive that somebody reads or writes, is left for later.
 */
export const makeMoving = Effect.fn("makeMoving")(function* () {
  const blobs = yield* Blobs;
  const store = yield* StorageStore;
  const files = yield* StoredFiles;
  const archives = yield* makeArchiveMoves();
  const working = yield* FiberMap.make<StorageId>();
  const stirs = yield* Queue.sliding<void>(1);

  const targetOf = (from: StorageId) => Effect.map(ask(store.moving), (all) => all.find(({ id }) => id === from)?.to);

  /** Goes through all of it until it is empty, somebody has to do something, or the run is over. */
  const empty = Effect.fnUntraced(function* (run: MoveRun) {
    const { from, to } = run;
    const isSamePlace = yield* Effect.retry(blobs.isSame(to, from), AGAIN);
    const isOurs = ask(store.renew(run));
    const unmoved = new Map<string, Left>();
    let toldAt = 0;
    const tell = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      if (now - toldAt >= TOLD_EVERY) {
        toldAt = now;
        yield* ask(store.stir(from));
      }
    });
    /** What is wrong with one alone does not keep the others. */
    const one = (left: Left, move: Effect.Effect<boolean, BlobProblem>) => {
      const skip = (_reason: BlobProblem["reason"], error: BlobProblem) =>
        Effect.gen(function* () {
          yield* Effect.logWarning("Something was not moved to another storage", { what: left, error });
          unmoved.set(left.id, left);
          return true;
        });

      return move.pipe(
        Effect.retry({ ...AGAIN, while: ({ reason }) => reason._tag === "Unavailable" }),
        Effect.tap(tell),
        Effect.catchReasons("BlobProblem", { Missing: skip, Damaged: skip }),
      );
    };

    while (yield* isOurs) {
      const later = new Set<StoredFileId>();
      for (;;) {
        const failed = [...unmoved.values()].flatMap((left) =>
          left._tag === "File" ? [StoredFileId.make(left.id)] : [],
        );
        const some = yield* files.wholeIn(from, [...later, ...failed]);
        if (some.length === 0 || !(yield* isOurs)) {
          break;
        }
        yield* Effect.forEach(
          some,
          (id) =>
            Effect.map(one({ _tag: "File", id }, files.move(id, run, isSamePlace)), (isDone) => {
              if (!isDone) {
                later.add(id);
              }
            }),
          { concurrency: AT_ONCE, discard: true },
        );
      }
      const notYet = (yield* archives.archivedIn(from)).filter((id: EnvironmentId) => !unmoved.has(id));
      for (const id of notYet) {
        if (yield* isOurs) {
          yield* one({ _tag: "Archive", id }, archives.move(id, run, isSamePlace));
        }
      }
      // One that may be read but not written would stay for ever. What is wrong with others is not in the way.
      yield* Effect.retry(files.gather(from), AGAIN);
      // What nobody needs is in the way too, until it is swept away.
      yield* files.sweep;
      const { count, copies } = (yield* ask(store.all)).find(({ id }) => id === from) ?? { count: 0, copies: 0 };
      if (!(yield* isOurs)) {
        return;
      }
      if (count + copies <= unmoved.size && !(yield* ask(store.isArchiving))) {
        const { size } = unmoved;
        yield* size === 0
          ? ask(store.finish(run))
          : ask(
              store.halt(run, size === 1 ? "1 file wasn't moved" : `${size} files weren't moved`, [
                ...unmoved.values(),
              ]),
            );
        return;
      }
      yield* Effect.sleep(LOOKED_EVERY);
    }
  });

  /** Does that while this server has the row, and ends once there is nothing more to do. */
  const work = Effect.fnUntraced(function* (from: StorageId) {
    const isDone = yield* Deferred.make<void>();
    const once = Effect.gen(function* () {
      const to = yield* targetOf(from);
      const run = to === undefined ? undefined : yield* ask(store.begin(from, to));
      if (run !== undefined) {
        yield* empty(run).pipe(
          Effect.catchTag("BlobProblem", (error) =>
            Effect.flatMap(blobs.areThere([run.from, run.to]), (isThere) =>
              // It goes on by itself once the plugin is back.
              isThere
                ? Effect.andThen(
                    Effect.logWarning("Stopped moving a storage", { storage: from, error }),
                    ask(store.halt(run, error.message, [])),
                  )
                : Effect.void,
            ),
          ),
        );
      }
      // Of what did not come to its end there may be copies.
      yield* Effect.andThen(Effect.ignore(files.gather()), archives.tidy);
      yield* Deferred.succeed(isDone, undefined);
      return yield* Effect.never;
    });
    yield* Effect.raceFirst(store.whileHolding(from, once), Deferred.await(isDone));
  });

  yield* Effect.gen(function* () {
    const all = yield* ask(store.moving);
    for (const { id, to } of all) {
      // Plugins start later than this does, and may be off.
      if (!(yield* blobs.areThere([id, to]))) {
        continue;
      }
      yield* FiberMap.run(working, id, throughOutages(work(id)), { onlyIfMissing: true });
    }
    yield* Effect.timeoutOption(Queue.take(stirs), LOOKED_EVERY);
  }).pipe(throughOutages, passingOver("It was not looked for storages to move"), Effect.forever, Effect.forkScoped);
  // What a server left behind that stopped in the middle, and nobody goes on with.
  yield* archives.tidy.pipe(
    throughOutages,
    passingOver("Copies of archives were not tidied up"),
    Effect.repeat(Schedule.spaced(Duration.hours(1))),
    Effect.forkScoped,
  );

  return {
    stir: Effect.asVoid(Queue.offer(stirs, undefined)),
    someArchiveIn: archives.someIn,
    /** Takes away what copies there are in a storage, as far as that lets go of them now. */
    clear: (id: StorageId) =>
      Effect.andThen(files.gather(id), archives.tidy).pipe(
        Effect.timeout(REMOVED_IN),
        Effect.ignore({ log: "Warn", message: "Copies were left in a storage" }),
      ),
  };
});
