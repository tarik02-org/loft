import { AttachmentId } from "@loft/domain/Attachment";
import { CredentialRef } from "@loft/domain/Credential";
import { EnvironmentId } from "@loft/domain/Environment";
import { StorageId, StorageKindId } from "@loft/domain/Storage";
import type { PluginPlace } from "@loft/domain/Storage";
import type { ThreadId } from "@loft/domain/Thread";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import type * as Layer from "effect/Layer";

import { StorageStore } from "../../../src/blobs/StorageStore.ts";
import type { MoveRun } from "../../../src/blobs/StorageStore.ts";
import type { Archive } from "../../../src/environments/MachineArchive.ts";
import { StoredFileId } from "../../../src/files/StoredFiles.ts";
import type { StoredFileQueries } from "../../../src/files/StoredFilesLive.ts";
import { UploadStore } from "../../../src/files/UploadStore.ts";

/** What refers to files and storages, wherever that is kept. */
export class StoredGround extends Context.Service<
  StoredGround,
  {
    readonly attachment: (name: string, fileId: StoredFileId | null) => Effect.Effect<AttachmentId>;
    /** The file that one refers to; nothing if there is none. */
    readonly fileOf: (id: AttachmentId) => Effect.Effect<StoredFileId | null | undefined>;
    /** The conversation that it was saved in. */
    readonly thread: (id: AttachmentId, title: string) => Effect.Effect<ThreadId>;
    readonly machine: (name: string, archive: Archive | null) => Effect.Effect<EnvironmentId>;
    /** The same rows, as another server has them. */
    readonly another: Effect.Effect<StorageStore["Service"]>;
    /** So long goes by for all rows. */
    readonly passes: (time: Duration.Duration) => Effect.Effect<void>;
  }
>()("@loft/server/test/StoredGround") {}

export type StoredHere = StorageStore | UploadStore | StoredGround;

const BUCKET: PluginPlace = {
  _tag: "Plugin",
  kind: StorageKindId.make("s3"),
  settings: { bucket: "box", parts: [1, null] },
  credential: CredentialRef.make("loft/box"),
};
const HOUR = Duration.hours(1);
const KEY = Uint8Array.of(1, 0, 255);
const NOWHERE = StorageId.make("00000000-0000-4000-8000-000000000000");

export const storageHere = Effect.flatMap(StorageStore, (store) => store.add({ name: "box", place: BUCKET }));

/** One that is not whole. */
export const begunIn = Effect.fnUntraced(function* (files: StoredFileQueries, storage: StorageId, size = 10) {
  const id = StoredFileId.make(crypto.randomUUID());
  yield* files.add({ id, storage, key: KEY });
  yield* files.grow(id, size);
  return id;
});

export const wholeIn = Effect.fnUntraced(function* (
  files: StoredFileQueries,
  storage: StorageId,
  fingerprint: string = crypto.randomUUID(),
  size?: number,
) {
  const id = yield* begunIn(files, storage, size);
  yield* files.settle(id, fingerprint);
  return id;
});
const archiveIn = (storage: StorageId, sizes: ReadonlyArray<number>, alsoIn?: StorageId): Archive => ({
  id: crypto.randomUUID(),
  at: 0,
  storage,
  ...(alsoIn === undefined ? {} : { alsoIn }),
  key: "",
  folders: [{ folder: "~/work", parts: sizes.map((size) => ({ size, sha256: "" })) }],
});
const rowOf = Effect.fnUntraced(function* (id: StorageId) {
  const all = yield* (yield* StorageStore).all;
  return all.find((one) => one.id === id);
});
/** Moves all that is in one to the other, in a run that this server holds until the scope closes. */
export const runningTo = Effect.fnUntraced(function* (from: StorageId, to: StorageId) {
  const store = yield* StorageStore;
  yield* store.move(from, to);
  yield* Effect.forkScoped(store.whileHolding(from, Effect.never));
  return yield* Effect.suspend(() => store.begin(from, to)).pipe(
    Effect.tap((run) => (run === undefined ? Effect.void : store.renew(run))),
    Effect.flatMap((run) =>
      run === undefined ? Effect.undefined : Effect.map(store.renew(run), (isHeld) => (isHeld ? run : undefined)),
    ),
    waitUntil("the run to be held", (run): run is MoveRun => run !== undefined),
  );
});
const isRefused = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.map(Effect.exit(effect), Exit.isFailure);

/** What the stores of files, of those on their way and of storages promise together, wherever they keep them. */
export const storedRowsContract = <E, R>(
  where: Layer.Layer<StoredHere | R, E>,
  fileQueries: Effect.Effect<StoredFileQueries, never, R>,
) => {
  const begun = (storage: StorageId, size?: number) =>
    Effect.flatMap(fileQueries, (files) => begunIn(files, storage, size));
  const whole = (storage: StorageId, fingerprint?: string, size?: number) =>
    Effect.flatMap(fileQueries, (files) => wholeIn(files, storage, fingerprint, size));

  layer(where)("a store of storages", (it) => {
    it.effect("has one that new files go to, the folder at first, which stands before the others", () =>
      Effect.gen(function* () {
        const store = yield* StorageStore;
        const before = yield* store.fresh;
        const [one, other] = [yield* storageHere, yield* storageHere];
        const newId = crypto.randomUUID();
        expect(yield* store.add({ name: "named", place: BUCKET }, newId)).toBe(newId);
        expect(yield* isRefused(store.add({ name: "again", place: BUCKET }, newId))).toBe(true);
        expect((yield* store.all)[0]).toMatchObject({ id: before, place: { _tag: "Folder" }, takesNew: true });
        expect(yield* rowOf(one)).toEqual({
          id: one,
          name: "box",
          place: BUCKET,
          takesNew: false,
          movesTo: null,
          moveSize: 0,
          moveProblem: null,
          unmoved: [],
          count: 0,
          copies: 0,
          size: 0,
        });
        yield* store.use(one);
        yield* store.use(other);
        expect(yield* store.fresh).toBe(other);
        expect((yield* store.all).filter(({ takesNew }) => takesNew)).toHaveLength(1);
        yield* store.change(one, { name: "renamed", place: { ...BUCKET, settings: { bucket: "other" } } });
        expect(yield* rowOf(one)).toMatchObject({
          name: "renamed",
          place: { ...BUCKET, settings: { bucket: "other" } },
        });
        expect([yield* store.get(one), yield* store.get(NOWHERE)]).toEqual([
          { name: "renamed", place: { ...BUCKET, settings: { bucket: "other" } } },
          undefined,
        ]);
        expect(yield* store.places).toContainEqual({ ...BUCKET, settings: { bucket: "other" } });
        yield* store.use(before);
      }),
    );

    it.effect("counts what is in each, files and archives, and apart from it copies of what is elsewhere", () =>
      Effect.gen(function* () {
        const [files, ground] = [yield* fileQueries, yield* StoredGround];
        const [here, there] = [yield* storageHere, yield* storageHere];
        yield* begun(here, 5);
        const moved = yield* whole(here, undefined, 10);
        yield* files.mark(moved, { from: here, to: there });
        yield* ground.machine("one", archiveIn(here, [100, 200]));
        yield* ground.machine("other", archiveIn(there, [1000], here));
        yield* ground.machine("none", null);
        expect(yield* rowOf(here)).toMatchObject({ count: 3, size: 315, copies: 1 });
        expect(yield* rowOf(there)).toMatchObject({ count: 1, size: 1000, copies: 1 });
      }),
    );

    it.effect("lets go of none that has something in it or that another one is moved to, but forgets copies", () =>
      Effect.gen(function* () {
        const [store, files, ground] = [yield* StorageStore, yield* fileQueries, yield* StoredGround];
        const [here, there] = [yield* storageHere, yield* storageHere];
        const file = yield* whole(here);
        yield* files.mark(file, { from: here, to: there });
        yield* ground.machine("copied", archiveIn(here, [1], there));
        expect(yield* isRefused(store.remove(here))).toBe(true);
        yield* store.move(here, there);
        expect(yield* isRefused(store.remove(there))).toBe(true);
        expect(yield* files.get(file)).toMatchObject({ alsoIn: there });
        yield* store.stop(here);
        yield* store.remove(there);
        expect(yield* rowOf(there)).toBeUndefined();
        expect(yield* files.get(file)).toMatchObject({ storage: here, alsoIn: null });
        const archived = yield* storageHere;
        yield* ground.machine("archived", archiveIn(archived, [1]));
        expect(yield* isRefused(store.remove(archived))).toBe(true);
      }),
    );

    it.effect("says how much there was as a move began, and begins anew only for another place", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* StorageStore, yield* StoredGround];
        const [from, to, other] = [yield* storageHere, yield* storageHere, yield* storageHere];
        yield* whole(from, undefined, 10);
        yield* ground.machine("moved", archiveIn(from, [90]));
        expect(yield* isRefused(store.move(from, from))).toBe(true);
        expect(yield* isRefused(store.move(from, NOWHERE))).toBe(true);
        yield* store.move(from, to);
        expect(yield* rowOf(from)).toMatchObject({ movesTo: to, moveSize: 100 });
        expect(yield* store.moving).toContainEqual({ id: from, to });
        yield* whole(from, undefined, 5);
        yield* store.move(from, to);
        expect(yield* rowOf(from)).toMatchObject({ moveSize: 100 });
        yield* store.move(from, other);
        expect(yield* rowOf(from)).toMatchObject({ movesTo: other, moveSize: 105 });
        yield* store.stop(from);
        expect(yield* rowOf(from)).toMatchObject({ movesTo: null });
        expect((yield* store.moving).map(({ id }) => id)).not.toContain(from);
      }),
    );

    it.effect("listens to one run at a time, for as long as that is held and wanted", () =>
      Effect.gen(function* () {
        const store = yield* StorageStore;
        const [from, to] = [yield* storageHere, yield* storageHere];
        const left = [{ _tag: "File", id: yield* whole(from) } as const];
        yield* store.move(from, to);
        expect(yield* store.begin(from, from)).toBeUndefined();
        const unheld = yield* Effect.flatMap(store.begin(from, to), Effect.fromNullishOr);
        // It is of nobody yet.
        expect(yield* store.renew(unheld)).toBe(false);
        const before = yield* runningTo(from, to);
        const now = yield* Effect.flatMap(store.begin(from, to), Effect.fromNullishOr);
        yield* store.finish(before);
        yield* store.halt(before, "It is late", []);
        expect([yield* store.renew(before), yield* store.renew(now)]).toEqual([false, true]);
        expect(yield* rowOf(from)).toMatchObject({ movesTo: to, moveProblem: null });

        yield* store.halt(now, "1 was not moved", left);
        expect(yield* rowOf(from)).toMatchObject({ movesTo: to, moveProblem: "1 was not moved", unmoved: left });
        expect([yield* store.renew(now), yield* store.begin(from, to)]).toEqual([false, undefined]);
        expect((yield* store.moving).map(({ id }) => id)).not.toContain(from);
        yield* store.move(from, to);
        expect(yield* rowOf(from)).toMatchObject({ moveProblem: null, unmoved: [] });
        const last = yield* Effect.flatMap(store.begin(from, to), Effect.fromNullishOr);
        yield* store.finish(last);
        expect(yield* rowOf(from)).toMatchObject({ movesTo: null });
        yield* store.halt(last, "It is over", left);
        expect(yield* rowOf(from)).toMatchObject({ moveProblem: null });
      }).pipe(Effect.scoped),
    );

    it.effect("has one server hold it, and another one as soon as that lets go", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* StorageStore, yield* StoredGround];
        const other = yield* ground.another;
        const id = yield* storageHere;
        const held = new Set<string>();
        const holding = (by: string) =>
          Effect.andThen(
            Effect.sync(() => held.add(by)),
            Effect.never,
          );
        const first = yield* Effect.forkChild(store.whileHolding(id, holding("first")));
        yield* Effect.sync(() => held.has("first")).pipe(waitUntil("the first one to have it", Boolean));
        const second = yield* Effect.forkChild(other.whileHolding(id, holding("second")));
        yield* Effect.sync(() => held.size).pipe(stays((count) => count === 1));
        expect([...held]).toEqual(["first"]);
        yield* Effect.forEach([first, second], Fiber.interrupt);
        yield* Effect.forkScoped(other.whileHolding(id, holding("third")));
        yield* Effect.sync(() => held.has("third")).pipe(waitUntil("another one to have it", Boolean));
      }).pipe(Effect.scoped),
    );

    it.effect("knows what could not be moved by the names that people have for it", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* StorageStore, yield* StoredGround];
        const storage = yield* storageHere;
        const [saved, sent] = [yield* whole(storage), yield* whole(storage)];
        const threadId = yield* ground.thread(yield* ground.attachment("tides.txt", saved), "Tides");
        yield* ground.attachment("alone.txt", sent);
        const environmentId = yield* ground.machine("harbour", archiveIn(storage, [1]));
        expect(
          yield* store.named([
            { _tag: "File", id: saved },
            { _tag: "File", id: sent },
            { _tag: "Archive", id: environmentId },
            { _tag: "Archive", id: EnvironmentId.make(NOWHERE) },
          ]),
        ).toEqual([
          { _tag: "File", name: "tides.txt", thread: { id: threadId, title: "Tides" } },
          { _tag: "File", name: "alone.txt", thread: null },
          { _tag: "Archive", environmentId, name: "harbour" },
        ]);
      }),
    );
  });

  layer(where)("a store of files", (it) => {
    it.effect("has a file from before it is whole, and never makes it smaller", () =>
      Effect.gen(function* () {
        const files = yield* fileQueries;
        const storage = yield* storageHere;
        const id = yield* begun(storage, 20);
        yield* files.grow(id, 10);
        const row = { id, storage, alsoIn: null, key: KEY, size: 20 };
        expect(yield* files.get(id)).toEqual(row);
        expect(yield* files.all).toContainEqual(row);
        expect(yield* files.get(StoredFileId.make(NOWHERE))).toBeUndefined();
        expect(yield* isRefused(begun(NOWHERE))).toBe(true);
        yield* files.remove(id);
        expect(yield* files.get(id)).toBeUndefined();
      }),
    );

    it.effect("has equal files once in each storage", () =>
      Effect.gen(function* () {
        const files = yield* fileQueries;
        const [here, there] = [yield* storageHere, yield* storageHere];
        const print = crypto.randomUUID();
        const [one, two, other] = [yield* begun(here), yield* begun(here), yield* begun(there)];
        expect(yield* files.findLike(print, here)).toBeUndefined();
        const settled = yield* Effect.forEach([one, two, other, one], (id) => files.settle(id, print));
        expect(settled).toEqual([true, false, true, true]);
        expect([yield* files.findLike(print, here), yield* files.findLike(print, there)]).toEqual([one, other]);
      }),
    );

    it.effect("hides what nobody has referred to for so long, and says what is to go", () =>
      Effect.gen(function* () {
        const [files, uploads, ground] = [yield* fileQueries, yield* UploadStore, yield* StoredGround];
        const storage = yield* storageHere;
        const [print, printOfLast] = [crypto.randomUUID(), crypto.randomUUID()];
        const [had, coming, wholeFile, found] = [
          yield* whole(storage),
          yield* begun(storage),
          yield* whole(storage),
          yield* whole(storage, print),
        ];
        const broken = yield* begun(storage);
        yield* ground.attachment("had", had);
        // All of it has come, and nobody has said yet that it is over.
        const last = yield* whole(storage, printOfLast);
        for (const fileId of [coming, last]) {
          yield* uploads.add({ id: AttachmentId.make(crypto.randomUUID()), name: "coming", size: 9, fileId });
        }
        const mine = new Set([had, coming, last, wholeFile, found, broken]);
        const hidden = Effect.map(files.hidden(HOUR), (all) => all.map(({ id }) => id).filter((id) => mine.has(id)));
        yield* files.hideUnused(HOUR);
        expect(yield* hidden).toEqual([]);
        yield* ground.passes(Duration.hours(2));
        yield* files.findLike(print, storage);
        // Nobody finds those any more, but they have to be there for so long since somebody wrote to them.
        yield* files.hideUnused(HOUR);
        expect(new Set(yield* hidden)).toEqual(new Set([wholeFile, broken]));
        expect(yield* files.findLike(print, storage)).toBe(found);
        expect(yield* files.findLike(printOfLast, storage)).toBe(last);
        expect(yield* isRefused(files.remove(had))).toBe(true);
        expect(yield* isRefused(files.remove(coming))).toBe(true);
      }),
    );

    it.effect("answers with some that are whole in a storage, but for those that are not wanted", () =>
      Effect.gen(function* () {
        const files = yield* fileQueries;
        const [here, there] = [yield* storageHere, yield* storageHere];
        yield* begun(here);
        yield* whole(there);
        const all = yield* Effect.forEach(Array.from({ length: 52 }), () => whole(here));
        const some = (yield* files.wholeIn(here, [])).map(({ id }) => id);
        const rest = (yield* files.wholeIn(here, some)).map(({ id }) => id);
        expect(some).toHaveLength(50);
        expect(new Set([...some, ...rest])).toEqual(new Set(all));
      }),
    );

    it.effect("notes where bytes of a file are to be, in one other place at a time", () =>
      Effect.gen(function* () {
        const [files, store] = [yield* fileQueries, yield* StorageStore];
        const [from, to, third] = [yield* storageHere, yield* storageHere, yield* storageHere];
        const id = yield* whole(from);
        const marks = [
          yield* files.mark(id, { from: to, to: third }),
          yield* files.mark(id, { from, to }),
          yield* files.mark(id, { from, to }),
          yield* files.mark(id, { from, to: third }),
        ];
        expect(marks).toEqual([false, true, true, false]);
        const strewn = (storage?: StorageId) => Effect.map(files.strewn(storage), (all) => all.includes(id));
        expect([yield* strewn(), yield* strewn(to), yield* strewn(from)]).toEqual([true, true, false]);
        yield* store.move(from, to);
        // It is on its way there, so nobody is to take that away.
        expect([yield* strewn(), yield* files.held(id)]).toMatchObject([false, { id, alsoIn: to, isGoing: true }]);
        yield* store.stop(from);
        expect([yield* strewn(), yield* files.held(id)]).toMatchObject([true, { isGoing: false }]);
        yield* files.unmark(id);
        expect(yield* files.get(id)).toMatchObject({ storage: from, alsoIn: null });
        expect(yield* strewn()).toBe(false);
      }),
    );

    it.effect("leads a file to another storage only in the run that has all of it there", () =>
      Effect.gen(function* () {
        const [files, store] = [yield* fileQueries, yield* StorageStore];
        const [from, to] = [yield* storageHere, yield* storageHere];
        const print = crypto.randomUUID();
        const [id, equal, begunFile, same] = [
          yield* whole(from),
          yield* whole(from, print),
          yield* begun(from),
          yield* whole(from),
        ];
        yield* whole(to, print);
        const before = yield* runningTo(from, to);
        const run = yield* Effect.flatMap(store.begin(from, to), Effect.fromNullishOr);
        yield* Effect.forEach([equal, begunFile], (one) => files.mark(one, { from, to }));
        expect(yield* files.moveTo(id, run, false)).toBe("NoMore");
        yield* files.mark(id, { from, to });
        expect(yield* files.moveTo(id, before, false)).toBe("NoMore");
        expect(yield* files.get(id)).toMatchObject({ storage: from });
        expect(yield* files.moveTo(id, run, false)).toBe("Moved");
        expect(yield* files.get(id)).toMatchObject({ storage: to, alsoIn: from });
        expect(yield* files.moveTo(id, run, false)).toBe("NoMore");
        expect(yield* files.moveTo(equal, run, false)).toBe("Like");
        expect(yield* files.moveTo(begunFile, run, false)).toBe("NoMore");
        // Where both are one place, nothing is anywhere else.
        expect(yield* files.moveTo(same, run, true)).toBe("Moved");
        expect(yield* files.get(same)).toMatchObject({ storage: to, alsoIn: null });
        const late = yield* whole(from);
        yield* files.mark(late, { from, to });
        yield* store.stop(from);
        expect(yield* files.moveTo(late, run, false)).toBe("NoMore");
      }).pipe(Effect.scoped),
    );

    it.effect("has all who refer to a file refer to its like, once nobody could have just found it", () =>
      Effect.gen(function* () {
        const [files, ground] = [yield* fileQueries, yield* StoredGround];
        const [here, there] = [yield* storageHere, yield* storageHere];
        const print = crypto.randomUUID();
        const [id, like, alone] = [yield* whole(here, print), yield* whole(there, print), yield* whole(here)];
        const all = [yield* ground.attachment("one", id), yield* ground.attachment("two", id)];
        const other = yield* ground.attachment("other", alone);
        expect(yield* files.join(id, there, HOUR)).toBe(false);
        yield* ground.passes(Duration.hours(2));
        expect([yield* files.join(alone, there, HOUR), yield* files.join(like, there, HOUR)]).toEqual([false, false]);
        yield* ground.passes(Duration.hours(2));
        expect(yield* files.join(id, there, HOUR)).toBe(true);
        expect(yield* Effect.forEach([...all, other], ground.fileOf)).toEqual([like, like, alone]);
        expect([yield* files.findLike(print, here), yield* files.findLike(print, there)]).toEqual([undefined, like]);
      }),
    );
  });

  layer(where)("a store of files on their way", (it) => {
    it.effect("goes on only from where one is, and makes an attachment of it at the end", () =>
      Effect.gen(function* () {
        const [uploads, ground] = [yield* UploadStore, yield* StoredGround];
        const fileId = yield* begun(yield* storageHere);
        const id = AttachmentId.make(crypto.randomUUID());
        yield* uploads.add({ id, name: "tides.bin", size: 30, fileId });
        const [one, two] = [Uint8Array.of(1), Uint8Array.of(2, 0)];
        const done = [
          yield* uploads.hold(id, { from: 0, at: 4, rest: one }),
          yield* uploads.hold(id, { from: 0, at: 5, rest: two }),
        ];
        expect(yield* uploads.get(id)).toEqual({
          id,
          name: "tides.bin",
          size: 30,
          fileId,
          at: 4,
          hashes: new Uint8Array(),
          rest: one,
        });
        done.push(
          yield* uploads.advance(id, { from: 4, at: 10, hash: one }),
          yield* uploads.advance(id, { from: 4, at: 20, hash: one }),
          yield* uploads.advance(id, { from: 10, at: 20, hash: two }),
        );
        expect(yield* uploads.get(id)).toMatchObject({ at: 20, hashes: Uint8Array.of(1, 2, 0), rest: null });
        done.push(
          yield* uploads.finish(id, { from: 10, fileId, mimeType: "text/plain" }),
          yield* uploads.finish(id, { from: 20, fileId, mimeType: "text/plain" }),
        );
        expect(done).toEqual([true, false, true, false, true, false, true]);
        expect([yield* uploads.get(id), yield* ground.fileOf(id)]).toEqual([undefined, fileId]);
      }),
    );

    it.effect("forgets those that nobody goes on with, and keeps those that somebody does", () =>
      Effect.gen(function* () {
        const [uploads, ground] = [yield* UploadStore, yield* StoredGround];
        const storage = yield* storageHere;
        const begin = Effect.gen(function* () {
          const id = AttachmentId.make(crypto.randomUUID());
          yield* uploads.add({ id, name: "a", size: 9, fileId: yield* begun(storage) });
          return id;
        });
        const [left, going, removed] = [yield* begin, yield* begin, yield* begin];
        yield* uploads.remove(removed);
        yield* ground.passes(Duration.hours(2));
        yield* uploads.hold(going, { from: 0, at: 1, rest: KEY });
        yield* uploads.removeLeft(HOUR);
        const there = new Set((yield* uploads.all).map(({ id }) => id));
        expect([left, going, removed].map((id) => there.has(id))).toEqual([false, true, false]);
        expect(
          yield* isRefused(uploads.add({ id: left, name: "a", size: 9, fileId: StoredFileId.make(NOWHERE) })),
        ).toBe(true);
      }),
    );
  });
};
