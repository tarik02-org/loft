import { AttachmentId } from "@loft/domain/Attachment";
import type { StorageId } from "@loft/domain/Storage";
import { expect, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as Digest from "effect/crypto/Digest";
import * as TestClock from "effect/testing/TestClock";

import { Blobs } from "../src/blobs/Blobs.ts";
import { changeIn } from "../src/blobs/StorageStoreTest.ts";
import { StoredFiles } from "../src/files/StoredFiles.ts";
import { Uploads } from "../src/files/Uploads.ts";
import { Storages } from "../src/storages/Storages.ts";
import { bytesOf, isSame, makeBytesHere, MB } from "./support/kits/bytesHere.ts";
import type { BytesHere } from "./support/kits/bytesHere.ts";

const sweep = Effect.flatMap(StoredFiles, (files) => files.sweep);

/** Where new files go: the folder of the server, or a bucket. */
const PLACES = {
  "in the folder": ({ folder }: BytesHere) => folder,
  "in a bucket": ({ keepIn }: BytesHere) => Effect.map(keepIn("box"), ({ id }) => id),
};
const keeping = Effect.fnUntraced(function* (make: (here: BytesHere) => Effect.Effect<StorageId, unknown>) {
  const here = yield* makeBytesHere();
  const place = yield* Effect.orDie(make(here));
  return { here, place, count: Effect.map(here.namesIn(place), ({ length }) => length) };
});

for (const [where, make] of Object.entries(PLACES)) {
  it.effect(`stores equal files once ${where}, unreadable and by names that tell nothing`, () =>
    Effect.gen(function* () {
      const { here, place } = yield* keeping(make);
      const content = bytesOf(18 * MB, 1);
      const [one, two] = [yield* here.attach("one.bin", content), yield* here.attach("two.bin", content)];
      const other = yield* here.attach("other.bin", bytesOf(100, 2));
      const names = yield* here.namesIn(place);
      // Three parts of up to 8 MB, and the small one.
      expect(names).toHaveLength(4);
      expect(names.filter((name) => !/^files\/[\da-f]{2}\/[\da-f-]{36}-\d$/.test(name))).toEqual([]);
      const hash = yield* Effect.provide(
        Effect.flatMap(Digest.Digest, (digest) => digest.digestHex(Digest.sha256, content)),
        NodeCrypto.layer,
      );
      expect(names.join()).not.toContain(hash);
      const stored = yield* here.run(
        Effect.flatMap(Blobs, (blobs) => Effect.forEach(names, (name) => blobs.at(place).get(name))),
      );
      expect(stored.filter((bytes) => Buffer.from(bytes).includes("telling"))).toEqual([]);
      expect(yield* here.storage(place)).toMatchObject({ count: 2, size: 18 * MB + 100 });

      expect(isSame(yield* here.attached(one), content)).toBe(true);
      expect((yield* here.attached(other)).length).toBe(100);
      const id = yield* here.fileOf(two);
      const file = yield* here.run(Effect.flatMap(StoredFiles, (files) => files.open(id)));
      // It begins in the first part and ends in the last.
      const piece = yield* Stream.mkUint8Array(file.read(8 * MB - 3, 8 * MB + 10));
      expect(isSame(piece, content.subarray(8 * MB - 3, 16 * MB + 7))).toBe(true);
    }),
  );

  it.effect(`leaves nothing ${where} of what breaks off, is given up or is too large`, () =>
    Effect.gen(function* () {
      const { here, place } = yield* keeping(make);
      const files = yield* here.run(StoredFiles);
      const start = Stream.make(bytesOf(17 * MB, 3));
      const broke = yield* Effect.flip(files.keep(Stream.concat(start, Stream.fail("it broke" as const)), 50 * MB));
      expect([broke, yield* here.namesIn(place)]).toEqual(["it broke", []]);

      const isWaiting = yield* Deferred.make<void>();
      const waiting = Stream.fromEffect(Effect.andThen(Deferred.succeed(isWaiting, undefined), Effect.never));
      const adding = yield* Effect.forkChild(files.keep(Stream.concat(start, waiting), 50 * MB));
      yield* Deferred.await(isWaiting);
      yield* Fiber.interrupt(adding);
      expect(yield* here.namesIn(place)).toEqual([]);

      expect(yield* Effect.flip(files.keep(start, 10 * MB))).toMatchObject({ _tag: "FileTooLarge" });
      expect(yield* here.namesIn(place)).toEqual([]);
    }),
  );

  it.effect(`goes on with a file ${where} that comes in pieces of any size`, () =>
    Effect.gen(function* () {
      const { here, place, count } = yield* keeping(make);
      const { rows } = here;
      const uploads = yield* here.run(Uploads);
      const content = bytesOf(30 * MB, 9);
      const id = AttachmentId.make(crypto.randomUUID());
      yield* uploads.begin(id, { name: "tides.bin", size: content.length });
      const piece = (from: number, to: number) => Stream.make(content.subarray(from, to));
      const at = [
        yield* uploads.write(id, 0, Stream.concat(piece(0, 100), Stream.fail("it broke"))),
        yield* uploads.write(id, 100, piece(100, 3 * MB)),
      ];
      const rest = rows.uploads.get(id)?.rest ?? new Uint8Array();
      expect([rest.length > 3 * MB, Buffer.from(rest).includes("telling")]).toEqual([true, false]);
      // Parts and pieces meet again. Of two that go on at the same place, one is too late.
      at.push(yield* uploads.write(id, 3 * MB, piece(3 * MB, 19 * MB)));
      expect(at).toEqual([100, 3 * MB, 16 * MB]);
      // Whoever begins again writes nothing over what is there.
      expect(yield* Effect.flip(uploads.write(id, 0, Stream.make(bytesOf(8 * MB, 11))))).toMatchObject({
        _tag: "UploadMoved",
      });
      const both = yield* Effect.forEach(
        [1, 2],
        () => Effect.result(uploads.write(id, 16 * MB, piece(16 * MB, 30 * MB))),
        { concurrency: "unbounded" },
      );
      const done = both.map((one) => String(Result.isSuccess(one) ? one.success : one.failure._tag));
      expect(done.toSorted(Order.String)).toEqual([String(30 * MB), "UploadMoved"]);
      expect(isSame(yield* here.attached(id), content)).toBe(true);
      expect(yield* here.namesIn(place)).toHaveLength(4);

      // One that nobody goes on with is there for as long as it may still be.
      const left = AttachmentId.make(crypto.randomUUID());
      yield* uploads.begin(left, { name: "left.bin", size: 9 * MB });
      yield* uploads.write(left, 0, Stream.make(bytesOf(8 * MB, 10)));
      yield* TestClock.adjust("2 hours");
      yield* here.run(sweep);
      expect(yield* count).toBe(5);
      yield* uploads.remove(left);
      expect(yield* count).toBe(4);
    }),
  );

  it.effect(`forgets bytes ${where} once nobody has them, and not while they may be asked for again`, () =>
    Effect.gen(function* () {
      const { here, count } = yield* keeping(make);
      const { attachments } = here.rows;
      const [mine, shared] = [bytesOf(9 * MB, 4), bytesOf(50, 5)];
      const [one, two] = [yield* here.attach("a", mine), yield* here.attach("b", shared)];
      const copy = yield* here.attach("c", shared);
      yield* TestClock.adjust("2 hours");
      yield* here.run(sweep);
      expect(yield* count).toBe(3);
      attachments.delete(one);
      attachments.delete(two);
      const again = yield* here.attach("again", mine);
      yield* here.run(sweep);
      expect(yield* count).toBe(3);
      attachments.delete(again);
      yield* here.run(sweep);
      expect(yield* count).toBe(3);
      yield* TestClock.adjust("2 hours");
      yield* here.run(sweep);
      expect([yield* count, (yield* here.attached(copy)).length]).toEqual([1, 50]);
    }),
  );

  it.effect(`has the bytes ${where} of a file that is added while its like is forgotten`, () =>
    Effect.gen(function* () {
      const { here, count } = yield* keeping(make);
      const content = bytesOf(1000, 6);
      const files = yield* here.run(StoredFiles);
      const before = yield* files.keep(Stream.make(content), MB);
      yield* TestClock.adjust("2 hours");
      // Found, and nobody refers to it yet when the sweep comes.
      const found = yield* files.keep(Stream.make(content), MB);
      yield* files.sweep;
      expect(found.id).toBe(before.id);
      expect(isSame(yield* here.read(found.id), content)).toBe(true);
      yield* TestClock.adjust("2 hours");
      // The sweep comes first, while all of it is on its way.
      const after = yield* files.keep(Stream.concat(Stream.make(content), Stream.fromEffectDrain(files.sweep)), MB);
      expect(after.id).not.toBe(before.id);
      expect(isSame(yield* here.read(after.id), content)).toBe(true);
      expect(yield* count).toBe(1);
    }),
  );
}

it.effect("takes away later what a store did not give up at once", () =>
  Effect.gen(function* () {
    const here = yield* makeBytesHere();
    let isRefusing = false;
    const { objects } = yield* here.keepIn("box", {
      ways: [undefined, (method) => isRefusing && method === "DELETE"],
    });
    isRefusing = true;
    const files = yield* here.run(StoredFiles);
    yield* Effect.flip(files.keep(Stream.concat(Stream.make(bytesOf(9 * MB, 7)), Stream.fail("no")), 20 * MB));
    expect(objects.size).toBeGreaterThan(0);
    yield* TestClock.adjust("2 hours");
    yield* files.sweep;
    expect(objects.size).toBeGreaterThan(0);
    isRefusing = false;
    yield* files.sweep;
    expect(objects.size).toBe(0);
  }),
);

it.effect("goes on reading files where they are when another place is chosen", () =>
  Effect.gen(function* () {
    const here = yield* makeBytesHere();
    const folder = yield* here.folder;
    const content = bytesOf(200, 8);
    const before = yield* here.attach("before", content);
    const { objects } = yield* here.keepIn("box");
    const after = yield* here.attach("after", content);
    yield* here.run(Effect.flatMap(Storages, (storages) => storages.use(folder)));
    const both = yield* Effect.forEach([before, after], here.attached);
    expect(both.map((bytes) => isSame(bytes, content))).toEqual([true, true]);
    // Each place is whole without the other.
    expect([objects.size, (yield* here.namesIn(folder)).length]).toEqual([1, 1]);
  }),
);

it.effect("opens no part of a file that was changed, or that is another one", () =>
  Effect.gen(function* () {
    const here = yield* makeBytesHere();
    const { objects } = yield* here.keepIn("box");
    const [one, two] = [yield* here.attach("one", bytesOf(100, 1)), yield* here.attach("two", bytesOf(100, 2))];
    const [first = "", second = ""] = [...objects.keys()];
    const whole = objects.get(first) ?? new Uint8Array();
    const problemOf = (id: AttachmentId) => Effect.map(Effect.flip(here.attached(id)), ({ reason }) => reason._tag);
    objects.set(first, objects.get(second) ?? new Uint8Array());
    expect(yield* problemOf(one)).toBe("Damaged");
    objects.set(
      first,
      whole.map((byte, at) => (at === 40 ? byte ^ 1 : byte)),
    );
    expect(yield* problemOf(one)).toBe("Damaged");
    objects.delete(second);
    expect(yield* problemOf(two)).toBe("Missing");
    objects.set(first, whole);
    expect((yield* here.attached(one)).length).toBe(100);
    const id = yield* here.fileOf(one);
    changeIn(here.rows.files, id, () => true, { key: Uint8Array.of(1, 2, 3) });
    expect((yield* Effect.exit(here.attached(one)))._tag).toBe("Failure");
  }),
);
