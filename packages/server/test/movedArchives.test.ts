import type { StorageId } from "@loft/domain/Storage";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { Blobs } from "../src/blobs/Blobs.ts";
import { StoredFiles } from "../src/files/StoredFiles.ts";
import { Machines } from "../src/machines/Machines.ts";
import { Storages } from "../src/storages/Storages.ts";
import { broken, MB } from "./support/kits/bytesHere.ts";
import { arrived, awake, bringProvider, endMachines, folders, inside, using } from "./support/kits/machinery.ts";
import { bucketHere, MachinesHere, rowsHere } from "./support/kits/machinesHere.ts";
import { folder, keepIn, storage } from "./support/kits/storageKit.ts";

endMachines();

// What becomes of files on the same way is in `movedStorages.test.ts`.

const archivesIn = Effect.fnUntraced(function* (id: StorageId) {
  return yield* (yield* Blobs).at(id).list("machines/");
});
/** Waits until nothing goes on there: all is moved, or it stopped. */
const isOver = (id: StorageId) =>
  storage(id).pipe(waitUntil("it to be over", ({ moving }) => moving === null || moving.problem !== null));
const bucketAdded = Effect.fnUntraced(function* (name: string, ...how: Parameters<typeof bucketHere>) {
  const made = yield* bucketHere(...how);
  return yield* (yield* Storages).add(name, made.place);
});
/** One that is archived where new files go, and what looks into it once it is back. */
const archived = Effect.gen(function* () {
  const of = yield* folders();
  yield* bringProvider(of);
  const { box } = yield* awake(of);
  yield* inside(of, box, "echo precious > ~/work/file");
  yield* (yield* Machines).update(box.id, { wanted: "archived" });
  yield* arrived(box.id, "archived");
  return { box, look: using(box, inside(of, box, "cat ~/work/file")) };
});

layer(MachinesHere, { excludeTestServices: true, timeout: "1 minute" })("an archive that is moved", (it) => {
  it.effect("goes with the files, and its machine comes back from there", () =>
    Effect.gen(function* () {
      const storages = yield* Storages;
      const from = yield* folder;
      const to = yield* bucketAdded("target");
      yield* (yield* StoredFiles).keep(Stream.make(new Uint8Array(100).fill(1)), MB);
      const { look } = yield* archived;
      yield* storages.move(from, to);
      expect(yield* isOver(from)).toMatchObject({ count: 0, size: 0, moving: null });
      expect([yield* archivesIn(from), (yield* storage(to)).count]).toEqual([[], 2]);
      expect(yield* look).toBe("precious");
      yield* storages.move(to, from);
      expect(yield* isOver(to)).toMatchObject({ count: 0, moving: null });
      yield* storages.remove(to);
      expect(yield* archivesIn(from)).toHaveLength(1);
    }),
  );

  it.effect("stays whole where it was if the copy is another one, which is told by its name", () =>
    Effect.gen(function* () {
      const storages = yield* Storages;
      const from = yield* keepIn((yield* bucketHere()).place);
      let isBroken = false;
      const to = yield* bucketAdded("breaks", { ways: [(bytes) => (isBroken ? broken(bytes) : bytes)] });
      const { box, look } = yield* archived;
      isBroken = true;
      yield* storages.move(from, to);
      expect(yield* isOver(from)).toMatchObject({
        count: 1,
        moving: {
          problem: "1 file wasn't moved",
          unmoved: [{ _tag: "Archive", environmentId: box.id, name: box.name }],
        },
      });
      expect(yield* look).toBe("precious");
      isBroken = false;
      yield* storages.move(from, to);
      expect(yield* isOver(from)).toMatchObject({ count: 0, moving: null });
      expect([yield* archivesIn(from), (yield* archivesIn(to)).length]).toEqual([[], 1]);
    }),
  );

  it.effect("is not kept by copies in a storage that lets nothing go, nor is that storage", () =>
    Effect.gen(function* () {
      const [storages, rows] = [yield* Storages, yield* rowsHere];
      let deleting: "works" | "is refused" | "is not answered" = "works";
      const lets = yield* bucketAdded("lets nothing go", {
        ways: [
          (bytes, key) => (key.startsWith("loft/check/") ? bytes : broken(bytes)),
          (method) => deleting === "is refused" && method === "DELETE",
          // Who asked gives up in the end.
          (method) => (deleting === "is not answered" && method === "DELETE" ? Effect.never : Effect.void),
        ],
      });
      const first = yield* keepIn((yield* bucketHere()).place);
      const second = yield* bucketAdded("second");
      const { look } = yield* archived;
      const leaveCopies = Effect.fnUntraced(function* (from: StorageId) {
        deleting = "is refused";
        yield* storages.move(from, lets);
        expect(yield* isOver(from)).toMatchObject({ moving: { problem: "1 file wasn't moved" } });
        // Until then the server tries to take the copies away again.
        yield* Effect.sync(() => rows.storages.get(from)?.holder).pipe(
          waitUntil("the server to be done with it", (holder) => holder === null),
        );
        yield* storages.stop(from);
        yield* storages.use(from);
        expect(yield* archivesIn(lets)).toHaveLength(1);
      });

      yield* leaveCopies(first);
      deleting = "is not answered";
      yield* storages.move(first, second);
      expect(yield* isOver(first)).toMatchObject({ count: 0, moving: null });

      yield* leaveCopies(second);
      yield* storages.remove(lets);
      expect((yield* storages.list).map(({ id }) => id)).not.toContain(lets);
      yield* storages.move(second, first);
      expect(yield* isOver(second)).toMatchObject({ count: 0, moving: null });
      expect(yield* look).toBe("precious");
    }),
  );
});
