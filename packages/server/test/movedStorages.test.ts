import { AttachmentId } from "@loft/domain/Attachment";
import type { StorageId } from "@loft/domain/Storage";
import { ThreadId } from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { changeIn } from "../src/blobs/StorageStoreTest.ts";
import { StoredFiles } from "../src/files/StoredFiles.ts";
import { Uploads } from "../src/files/Uploads.ts";
import { Storages } from "../src/storages/Storages.ts";
import { broken, bytesOf, isSame, makeBytesHere, MB } from "./support/kits/bytesHere.ts";
import type { BytesHere } from "./support/kits/bytesHere.ts";

const isFile = (key: string) => key.startsWith("loft/files/");
/** What only tried a bucket may be left there too. */
const filesIn = (objects: ReadonlyMap<string, unknown>) => [...objects.keys()].filter(isFile).length;
/** Breaks each file that it is given, and nothing that only tries it. */
const breaking = (bytes: Uint8Array, key: string) => (isFile(key) ? broken(bytes) : bytes);

const move = (from: StorageId, to: StorageId) => Effect.flatMap(Storages, (storages) => storages.move(from, to));
const removing = (id: StorageId) => Effect.flatMap(Storages, (storages) => storages.remove(id));
/** Waits until nothing goes on there: all is moved, or it stopped. What has to be tried again is, meanwhile. */
const over = ({ storage, passing }: BytesHere, id: StorageId) =>
  storage(id).pipe(
    passing("1 second"),
    waitUntil("it to be over", ({ moving }) => moving === null || moving.problem !== null),
  );
const readAll = (
  { attached }: BytesHere,
  all: ReadonlyArray<{ readonly id: AttachmentId; readonly content: Uint8Array }>,
) =>
  Effect.map(
    Effect.forEach(all, ({ id, content }) => Effect.map(attached(id), (bytes) => isSame(bytes, content))),
    (same) => same.every(Boolean),
  );

it.effect("moves all there is to a bucket and on to another one, and it can be read all the time", () =>
  Effect.gen(function* () {
    const here = yield* makeBytesHere();
    const { rows, run, storage, attach, attached, namesIn } = here;
    const from = yield* here.folder;
    const [first, second] = [yield* here.add("first"), yield* here.add("second")];
    const content = bytesOf(18 * MB, 7);
    const large = yield* attach("large.bin", content);
    const small = bytesOf(1000, 3);
    const equal = yield* attach("equal.bin", small);
    // An equal one is there already, and nobody has looked for either just now.
    const storages = yield* run(Storages);
    yield* storages.use(first.id);
    const there = yield* attach("there.bin", small);
    yield* storages.use(from);
    for (const id of rows.files.keys()) {
      changeIn(rows.files, id, () => true, { usedAt: -10 * 60 * 60 * 1000 });
    }
    const uploads = yield* run(Uploads);
    const coming = AttachmentId.make(crypto.randomUUID());
    const late = bytesOf(9 * MB, 5);
    yield* uploads.begin(coming, { name: "coming.bin", size: late.length });
    yield* uploads.write(coming, 0, Stream.make(late.subarray(0, 8 * MB)));

    const file = yield* here.fileOf(large);
    const opened = yield* run(Effect.flatMap(StoredFiles, (files) => files.open(file)));
    const beginning = yield* Stream.mkUint8Array(opened.read(0, 100));
    yield* storages.move(from, first.id);
    yield* storage(from).pipe(waitUntil("only what comes to be left", ({ count }) => count === 1));
    expect([yield* storage(from), yield* storage(first.id)]).toMatchObject([
      { takesNew: false, moving: { to: first.id, problem: null } },
      { takesNew: true },
    ]);
    // The rest of a download that began before.
    const rest = yield* Stream.mkUint8Array(opened.read(100, content.length - 100));
    expect(isSame(Buffer.concat([beginning, rest]), content)).toBe(true);
    yield* uploads.write(coming, 8 * MB, Stream.make(late.subarray(8 * MB)));
    expect(yield* over(here, from)).toMatchObject({ count: 0, size: 0, moving: null });
    expect(yield* namesIn(from)).toEqual([]);
    // Two equal ones are one there, beside the large one and the one that came.
    expect((yield* storage(first.id)).count).toBe(3);

    yield* storages.move(first.id, second.id);
    yield* over(here, first.id);
    expect([first.objects.size, (yield* storage(second.id)).count]).toEqual([0, 3]);
    const all = [
      { id: large, content },
      { id: coming, content: late },
      { id: equal, content: small },
      { id: there, content: small },
    ];
    expect(yield* readAll(here, all)).toBe(true);
    expect((yield* Effect.flip(storages.remove(second.id))).message).toBe("second is used for new files");
    yield* storages.remove(first.id);
    yield* storages.move(second.id, from);
    yield* over(here, second.id);
    expect(isSame(yield* attached(large), content)).toBe(true);
    yield* storages.remove(second.id);
  }),
);

it.effect("stops in the middle and leaves both as they are, and goes on when somebody wants it", () =>
  Effect.gen(function* () {
    const here = yield* makeBytesHere();
    const go = yield* Deferred.make<void>();
    let puts = 0;
    const { id: from } = yield* here.keepIn("box");
    const { id: to } = yield* here.add("target", {
      ways: [
        undefined,
        undefined,
        (method, key) => {
          puts += method === "PUT" && isFile(key) ? 1 : 0;
          return puts > 20 ? Deferred.await(go) : Effect.void;
        },
      ],
    });
    const all = yield* here.many(60, 11);
    yield* here.run(move(from, to));
    yield* Effect.sync(() => puts).pipe(waitUntil("some to be there", (count) => count > 20));
    yield* here.run(Effect.flatMap(Storages, (storages) => storages.stop(from)));
    yield* Deferred.succeed(go, undefined);
    // What was on its way is done, or taken back.
    yield* Effect.sync(() => [...here.rows.files.values()]).pipe(
      here.passing("1 second"),
      waitUntil("each file to be in one of them", (now) => now.every(({ alsoIn }) => alsoIn === null)),
    );
    const [left, there] = [yield* here.storage(from), yield* here.storage(to)];
    expect(left.moving).toBeNull();
    expect([left.count > 0, there.count > 0, left.count + there.count]).toEqual([true, true, all.length]);
    expect([(yield* here.namesIn(from)).length, (yield* here.namesIn(to)).length]).toEqual([left.count, there.count]);
    expect(yield* readAll(here, all)).toBe(true);
    yield* here.run(move(from, to));
    yield* over(here, from);
    expect([(yield* here.namesIn(from)).length, (yield* here.namesIn(to)).length]).toEqual([0, all.length]);
    expect(yield* readAll(here, all)).toBe(true);
  }),
);

it.effect("goes to another one after it was stopped, with what was not moved by then", () =>
  Effect.gen(function* () {
    const here = yield* makeBytesHere();
    const go = yield* Deferred.make<void>();
    const reached = yield* Deferred.make<void>();
    const { id: from } = yield* here.keepIn("box");
    const { id: to } = yield* here.add("target", {
      ways: [
        undefined,
        undefined,
        (method, key) =>
          method === "PUT" && isFile(key)
            ? Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(go))
            : Effect.void,
      ],
    });
    const { id: other } = yield* here.add("other");
    const all = yield* here.many(5, 61);
    yield* here.run(move(from, to));
    yield* Deferred.await(reached);
    yield* here.run(Effect.flatMap(Storages, (storages) => storages.stop(from)));
    yield* Deferred.succeed(go, undefined);
    yield* here.run(move(from, other));
    expect(yield* over(here, from)).toMatchObject({ count: 0, moving: null });
    expect([(yield* here.namesIn(from)).length, (yield* here.namesIn(to)).length]).toEqual([0, 0]);
    expect((yield* here.namesIn(other)).length).toBe(all.length);
    expect(yield* readAll(here, all)).toBe(true);
  }),
);

it.effect("says what was not moved and where that is, moves the rest, and tries again", () =>
  Effect.gen(function* () {
    const here = yield* makeBytesHere();
    const { rows, storage } = here;
    const source = yield* here.keepIn("box");
    const content = bytesOf(5000, 13);
    const id = yield* here.attach("damaged.bin", content);
    const thread = { id: ThreadId.make(crypto.randomUUID()), title: "Tides" };
    changeIn(rows.attachments, id, () => true, { thread });
    const others = yield* here.many(5, 17);
    let isBroken = true;
    const target = yield* here.add("target", {
      ways: [(bytes, key) => (isBroken && isFile(key) && bytes.length > 5000 ? broken(bytes) : bytes)],
    });
    yield* here.run(move(source.id, target.id));
    expect(yield* over(here, source.id)).toMatchObject({
      count: 1,
      moving: { problem: "1 file wasn't moved", unmoved: [{ _tag: "File", name: "damaged.bin", thread }] },
    });
    // The copy that was broken is taken away only after that was said.
    yield* Effect.sync(() => target.objects.size).pipe(
      here.passing("1 second"),
      waitUntil("the others alone to be there", (count) => count === others.length),
    );
    expect(yield* readAll(here, [...others, { id, content }])).toBe(true);
    isBroken = false;
    yield* here.run(move(source.id, target.id));
    expect(yield* over(here, source.id)).toMatchObject({ count: 0, moving: null });
    expect([yield* readAll(here, [{ id, content }]), (yield* storage(target.id)).count]).toEqual([true, 6]);
  }),
);

it.effect("stops all of it where a bucket cannot be used, and says why", () =>
  Effect.gen(function* () {
    const here = yield* makeBytesHere();
    const { rows } = here;
    const source = yield* here.keepIn("box");
    const all = yield* here.many(5, 17);
    const closed = yield* here.add("closed");
    const { credential } = yield* here.bucket({ username: "somebody" });
    changeIn(rows.storages, closed.id, () => true, { place: { ...closed.place, credential } });
    yield* here.run(move(source.id, closed.id));
    expect(yield* over(here, source.id)).toMatchObject({
      count: 5,
      moving: { problem: expect.stringContaining("can't be used"), unmoved: [] },
    });
    expect(yield* readAll(here, all)).toBe(true);

    // So does one that lets nothing be deleted.
    let isKeeping = false;
    const keeping = yield* here.add("keeping", {
      ways: [undefined, (method) => isKeeping && method === "DELETE"],
    });
    yield* here.run(move(source.id, keeping.id));
    yield* over(here, source.id);
    isKeeping = true;
    yield* here.run(move(keeping.id, source.id));
    expect(yield* over(here, keeping.id)).toMatchObject({
      size: 0,
      moving: { problem: expect.stringContaining("Not now") },
    });
    isKeeping = false;
    yield* here.run(move(keeping.id, source.id));
    expect(yield* over(here, keeping.id)).toMatchObject({ count: 0, moving: null });
    expect([keeping.objects.size, yield* readAll(here, all)]).toEqual([0, true]);
  }),
);

it.effect("moves all while a third storage cannot be used that has a copy of something", () =>
  Effect.gen(function* () {
    const here = yield* makeBytesHere();
    let deleting: "works" | "is refused" | "is not answered" = "works";
    const third = yield* here.add("third", {
      ways: [
        breaking,
        (method) => deleting === "is refused" && method === "DELETE",
        // Who asked gives up in the end.
        (method) => (deleting === "is not answered" && method === "DELETE" ? Effect.never : Effect.void),
      ],
    });
    const { id: from } = yield* here.keepIn("box");
    const all = yield* here.many(3, 47);
    const { id: to } = yield* here.add("target");
    const leaveCopies = Effect.fnUntraced(function* (storage: StorageId) {
      deleting = "is refused";
      yield* here.run(move(storage, third.id));
      expect(yield* over(here, storage)).toMatchObject({ count: 3, moving: { problem: "3 files weren't moved" } });
      expect((yield* Effect.flip(here.run(removing(third.id)))).message).toBe("third is used for new files");
      yield* Effect.sync(() => here.rows.storages.get(storage)?.holder).pipe(
        here.passing("1 second"),
        waitUntil("the server to be done with it", (holder) => holder === null),
      );
      const storages = yield* here.run(Storages);
      yield* storages.stop(storage);
      yield* storages.use(storage);
      expect(filesIn(third.objects)).toBe(3);
    });
    yield* leaveCopies(from);
    deleting = "is not answered";
    yield* here.run(move(from, to));
    expect(yield* over(here, from)).toMatchObject({ count: 0, moving: null });
    expect(yield* readAll(here, all)).toBe(true);

    // They keep neither a file nor the storage.
    yield* leaveCopies(to);
    const removal = yield* Effect.forkChild(here.run(removing(third.id)));
    yield* Effect.sync(() => here.rows.storages.has(third.id)).pipe(
      here.passing("1 second"),
      waitUntil("the storage to be gone", (isThere) => !isThere),
    );
    yield* Fiber.join(removal);
    yield* here.run(move(to, from));
    expect(yield* over(here, to)).toMatchObject({ count: 0, moving: null });
    expect(yield* readAll(here, all)).toBe(true);
  }),
);

it.effect("takes copies away in time that a storage did not let go of at once", () =>
  Effect.gen(function* () {
    const here = yield* makeBytesHere();
    let isKeeping = false;
    const third = yield* here.add("third", { ways: [breaking, (method) => isKeeping && method === "DELETE"] });
    const { id: from } = yield* here.keepIn("box");
    yield* here.many(1, 43);
    isKeeping = true;
    yield* here.run(move(from, third.id));
    expect(yield* over(here, from)).toMatchObject({ count: 1, moving: { problem: "1 file wasn't moved" } });
    yield* here.run(Effect.flatMap(Storages, (storages) => storages.stop(from)));
    const sweep = here.run(Effect.flatMap(StoredFiles, (files) => files.sweep));
    yield* sweep;
    expect(filesIn(third.objects)).toBe(1);
    isKeeping = false;
    yield* sweep;
    expect(filesIn(third.objects)).toBe(0);
  }),
);

it.effect("removes no storage that another one is moved to, or that has the only copy of something", () =>
  Effect.gen(function* () {
    const here = yield* makeBytesHere();
    const folder = yield* here.folder;
    const { id: from } = yield* here.keepIn("box");
    const { id: to } = yield* here.add("target", { ways: [breaking] });
    const all = yield* here.many(1, 59);
    yield* here.run(move(from, to));
    yield* over(here, from);
    const storages = yield* here.run(Storages);
    yield* storages.use(folder);
    const refused = yield* Effect.forEach([to, from, folder], (id) => Effect.flip(storages.remove(id)));
    expect(refused.map(({ message }) => message)).toEqual([
      "box is being moved to target",
      "box isn't empty",
      "The server's folder can't be removed",
    ]);
    // Nor does anything new come to one that is being emptied, or go on to another one that is filled.
    const others = [
      yield* Effect.flip(storages.use(from)),
      yield* Effect.flip(storages.move(folder, from)),
      yield* Effect.flip(storages.move(to, folder)),
      yield* Effect.flip(storages.move(folder, folder)),
    ];
    expect(others.map(({ message }) => message)).toEqual([
      "box is being moved to another storage",
      "box is being moved to another storage",
      "box is being moved to target",
      "Choose a different storage than Loft's server",
    ]);
    expect(yield* readAll(here, all)).toBe(true);
    yield* storages.stop(from);
    yield* storages.remove(to);
  }),
);

it.effect("has one run at a time write to a storage: another one that was before it leads no file anywhere", () =>
  Effect.gen(function* () {
    const here = yield* makeBytesHere();
    const { rows } = here;
    const { id: from } = yield* here.keepIn("box");
    const all = yield* here.many(1, 37);
    const puts: Array<string> = [];
    const { id: to } = yield* here.add("target", {
      ways: [
        undefined,
        undefined,
        (method, key) =>
          Effect.sync(() => {
            if (method === "PUT" && isFile(key)) {
              puts.push(key);
            }
          }),
      ],
    });
    const [before, now] = [crypto.randomUUID(), crypto.randomUUID()];
    // Held by somebody else, so that the server does not begin with it itself.
    changeIn(rows.storages, from, () => true, {
      movesTo: to,
      run: now,
      holder: "somebody",
      heldUntil: Number.MAX_SAFE_INTEGER,
    });
    const files = yield* here.run(StoredFiles);
    const id = yield* Effect.flatMap(files.wholeIn(from, []), ([one]) => Effect.fromNullishOr(one));
    const late = yield* files.move(id, { from, to, run: before }, false);
    expect([late, puts.length, (yield* here.storage(from)).count]).toEqual([false, 0, 1]);
    expect(yield* files.move(id, { from, to, run: now }, false)).toBe(true);
    expect([puts.length, yield* readAll(here, all)]).toEqual([1, true]);
  }),
);

it.effect("deletes nothing where two storages are the same bucket, by whatever address", () =>
  Effect.gen(function* () {
    const here = yield* makeBytesHere();
    const { id: from, place, settings, objects } = yield* here.keepIn("box");
    const all = yield* here.many(4, 19);
    const endpoint = yield* here.alias(settings.endpoint);
    const storages = yield* here.run(Storages);
    const to = yield* storages.add("the same", { ...place, settings: { ...settings, endpoint } });
    const before = new Set(objects.keys());
    yield* storages.move(from, to);
    expect(yield* over(here, from)).toMatchObject({ count: 0, moving: null });
    expect(new Set(objects.keys())).toEqual(before);
    expect(yield* readAll(here, all)).toBe(true);
  }),
);

it.effect("changes how a bucket is reached only if what is in it is found there", () =>
  Effect.gen(function* () {
    const here = yield* makeBytesHere();
    const { id, place } = yield* here.keepIn("box");
    const all = yield* here.many(1, 23);
    const other = yield* here.bucket();
    const storages = yield* here.run(Storages);
    const refused = yield* Effect.flip(storages.change(id, { ...other.place, name: "renamed" }));
    expect(refused).toMatchObject({ reason: { _tag: "Unavailable" }, detail: "What is in this storage is not there" });
    const { credential } = yield* here.bucket();
    yield* storages.change(id, { ...place, name: "renamed", credential });
    expect(yield* here.storage(id)).toMatchObject({ name: "renamed", place: { ...place, credential } });
    expect(yield* readAll(here, all)).toBe(true);
    const folder = yield* here.folder;
    expect((yield* Effect.flip(storages.change(folder, { ...place, name: "renamed" }))).message).toContain(
      "can't be changed",
    );
  }),
);

it.effect("says that the plugin of a storage is not there, and goes on with a move by itself once it is", () =>
  Effect.gen(function* () {
    const here = yield* makeBytesHere();
    const folder = yield* here.folder;
    const { id } = yield* here.keepIn("box");
    const all = yield* here.many(4, 53);
    yield* here.plugin.goes;
    expect(yield* here.storage(id)).toMatchObject({ isAway: true, count: 4 });
    expect((yield* here.storage(folder)).isAway).toBe(false);
    const [first] = all;
    expect((yield* Effect.flip(here.attached(first?.id ?? AttachmentId.make("")))).message).toContain("(s3)");
    for (const [from, to] of [
      [id, folder],
      [folder, id],
    ] as const) {
      expect(yield* Effect.flip(here.run(move(from, to)))).toMatchObject({ reason: { _tag: "Unavailable" } });
    }

    // As a server finds it that starts, whose plugins are not there yet.
    changeIn(here.rows.storages, id, () => true, { movesTo: folder });
    yield* here.passing("1 minute")(Effect.void);
    expect(yield* here.storage(id)).toMatchObject({ count: 4, moving: { problem: null } });
    yield* here.plugin.comes;
    expect(yield* over(here, id)).toMatchObject({ isAway: false, count: 0, moving: null });
    expect(yield* readAll(here, all)).toBe(true);
  }),
);

it.effect("takes no settings that the plugin cannot read", () =>
  Effect.gen(function* () {
    const here = yield* makeBytesHere();
    const { place, settings } = yield* here.bucket();
    const storages = yield* here.run(Storages);
    const wrong = { ...place, settings: { ...settings, endpoint: "box" } };
    expect(yield* Effect.flip(storages.add("wrong", wrong))).toMatchObject({
      detail: "These settings aren't valid for S3",
    });
  }),
);

it.effect("adds no bucket that does not give back what was put there", () =>
  Effect.gen(function* () {
    const here = yield* makeBytesHere();
    const add = (...how: Parameters<BytesHere["add"]>) =>
      Effect.map(Effect.flip(here.add(...how)), ({ message }) => message);
    expect(yield* add("breaks", { ways: [broken] })).toContain("returned different data");
    expect(yield* add("keeps", { ways: [undefined, (method) => method === "DELETE"] })).toContain("Not now");
    expect(yield* add("closed", { username: "somebody" })).toContain("Who are you?");
    expect((yield* here.run(Effect.flatMap(Storages, ({ list }) => list))).length).toBe(1);
  }),
);

it.effect("goes on in another server, which leaves nothing behind", () =>
  Effect.gen(function* () {
    const here = yield* makeBytesHere();
    const from = yield* here.folder;
    const all = yield* here.many(60, 29);
    const go = yield* Deferred.make<void>();
    let puts = 0;
    const target = yield* here.add("target", {
      ways: [
        undefined,
        undefined,
        (method, key) => {
          puts += method === "PUT" && isFile(key) ? 1 : 0;
          return puts > 20 ? Deferred.await(go) : Effect.void;
        },
      ],
    });
    yield* here.end;
    const scope = yield* Scope.make();
    const one = yield* Scope.provide(here.start, scope);
    yield* one(move(from, target.id));
    yield* Effect.sync(() => puts).pipe(waitUntil("some to be there", (count) => count > 20));
    yield* Scope.close(scope, Exit.void);
    yield* Deferred.succeed(go, undefined);
    expect((yield* here.storage(from)).count).toBeGreaterThan(0);

    const other = yield* here.start;
    yield* other(Effect.void);
    expect(yield* over(here, from)).toMatchObject({ count: 0, moving: null });
    expect((yield* here.storage(target.id)).takesNew).toBe(true);
    expect([(yield* here.namesIn(from)).length, target.objects.size]).toEqual([0, all.length]);
    expect(yield* readAll(here, all)).toBe(true);
  }),
);

it.effect("loses nothing with several servers, of which one stops, and a bucket that breaks what is written", () =>
  Effect.gen(function* () {
    const here = yield* makeBytesHere();
    const from = yield* here.folder;
    let puts = 0;
    let atOnce = 0;
    const writing = new Map<string, number>();
    const target = yield* here.add("broken", {
      ways: [
        (bytes, key) => {
          writing.set(key, (writing.get(key) ?? 1) - 1);
          puts += isFile(key) ? 1 : 0;
          return isFile(key) && puts % 4 === 0 ? broken(bytes) : bytes;
        },
        undefined,
        (method, key) =>
          Effect.gen(function* () {
            if (method === "PUT") {
              writing.set(key, (writing.get(key) ?? 0) + 1);
              atOnce = Math.max(atOnce, writing.get(key) ?? 0);
              yield* Effect.yieldNow;
            }
          }),
      ],
    });
    const all = yield* here.many(40, 41);
    const scope = yield* Scope.make();
    const one = yield* Scope.provide(here.start, scope);
    yield* here.start;
    yield* one(move(from, target.id));
    yield* Effect.sync(() => puts).pipe(waitUntil("some to be there", (count) => count > 5));
    yield* here.end;
    yield* Scope.close(scope, Exit.void);
    const last = yield* here.start;
    expect(yield* readAll(here, all)).toBe(true);
    // What was broken is not moved, until somebody tries again.
    while ((yield* over(here, from)).moving !== null) {
      yield* last(move(from, target.id));
    }
    expect([(yield* here.namesIn(from)).length, target.objects.size]).toEqual([0, all.length]);
    expect(yield* readAll(here, all)).toBe(true);
    expect(atOnce).toBe(1);
  }),
);
