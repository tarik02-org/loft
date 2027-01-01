import { ask } from "@loft/database/Store";
import type { StorageId } from "@loft/domain/Storage";
import * as Bytes from "effect/Bytes";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { BlobProblem } from "@loft/plugin/server/StorageKinds";
import { Blobs } from "./Blobs.ts";
import { PARTS_AT_ONCE } from "./sealedBlobs.ts";
import { StorageStore } from "./StorageStore.ts";
import type { MoveRun } from "./StorageStore.ts";

/** How long it may take to write one, which is less than a run is held for. */
const WRITTEN_IN = Duration.seconds(90);

/** How long a storage that may be gone is waited for. */
export const REMOVED_IN = Duration.seconds(5);

/** Copies blobs as they are, under the same names: what they are encrypted for. */
export const makeCopying = Effect.fn("makeCopying")(function* () {
  const blobs = yield* Blobs;
  const storages = yield* StorageStore;
  const remove = (names: ReadonlyArray<string>, from: StorageId) =>
    Effect.forEach(names, blobs.at(from).remove, { concurrency: PARTS_AT_ONCE, discard: true });
  return {
    /**
     * Answers whether all are there, as they are here. `false` if the run is over: another one may write them now, and
     * nobody but that one can say what is there. They are compared after the last one is written, by their bytes.
     */
    copy: Effect.fn("copyBlobs")(function* (names: ReadonlyArray<string>, run: MoveRun) {
      const [from, to] = [blobs.at(run.from), blobs.at(run.to)];
      const written = yield* Effect.forEach(
        names,
        Effect.fnUntraced(function* (name) {
          const bytes = yield* from.get(name);
          if (!(yield* ask(storages.renew(run)))) {
            return false;
          }
          yield* Effect.timeoutOrElse(to.put(name, bytes), {
            duration: WRITTEN_IN,
            orElse: () =>
              Effect.fail(new BlobProblem({ reason: { _tag: "Unavailable" }, detail: "It takes too long to write" })),
          });
          return true;
        }),
        { concurrency: PARTS_AT_ONCE },
      );
      if (written.includes(false)) {
        return false;
      }
      yield* Effect.forEach(
        names,
        Effect.fnUntraced(function* (name) {
          const [here, there] = yield* Effect.all([from.get(name), to.get(name)], { concurrency: 2 });
          if (!Bytes.Equivalence(here, there)) {
            return yield* new BlobProblem({ reason: { _tag: "Damaged" }, detail: "It came back as something else" });
          }
          return undefined;
        }),
        { concurrency: PARTS_AT_ONCE, discard: true },
      );
      return true;
    }),
    remove,
    /**
     * The same where that may not be in the way: what a storage does not let go of now is left there, and forgotten. Not
     * for one that something is moved to: what was given up may still be done, to what was written there since.
     */
    removeOrLeave: (names: ReadonlyArray<string>, from: StorageId) =>
      Effect.ignore(Effect.timeout(remove(names, from), REMOVED_IN), {
        log: "Warn",
        message: "Copies were left in a storage",
      }),
  };
});
