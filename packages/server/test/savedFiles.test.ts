import type { AttachmentId } from "@loft/domain/Attachment";
import { AttachmentId as Id } from "@loft/domain/Attachment";
import { CallId } from "@loft/domain/CallId";
import type { Environment } from "@loft/domain/Environment";
import type { CopyRule } from "@loft/domain/FileSettings";
import { ThreadId } from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Tool from "@loft/engine/Tool";
import * as ByteSource from "@loft/utils/ByteSource";
import { expect, layer } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { makeFileTools } from "../src/agent/copyTools.ts";
import type { Place } from "../src/agent/Places.ts";
import { changeIn } from "../src/blobs/StorageStoreTest.ts";
import { Attachments } from "../src/files/Attachments.ts";
import { Uploads } from "../src/files/Uploads.ts";
import { Machines } from "../src/machines/Machines.ts";
import { SentCallsTest } from "../src/mcp/SentCallsTest.ts";
import { MB } from "./support/kits/bytesHere.ts";
import { arrived, awake, bringProvider, endMachines, folders, machine, made } from "./support/kits/machinery.ts";
import { MachinesHere, rowsHere } from "./support/kits/machinesHere.ts";
import { utf8 } from "./support/plain.ts";
import { saveSettings } from "./support/saidSettings.ts";
import { projectIn } from "./support/threads.ts";

endMachines();

// What agents do with files that were sent, and what they save, is in `attachments.test.ts`.

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
/** Machines of several tests are awake at once. */
const MANY = { machines: { atOnce: 100 } };

/** For a message that is still to be sent. */
const add = Effect.fnUntraced(function* (name: string, content = name) {
  return yield* (yield* Attachments).add({ name, mimeType: "text/plain", content: Stream.make(utf8(content)) }, null);
});
const nowOf = Effect.fnUntraced(function* (id: AttachmentId) {
  const [now] = yield* (yield* Attachments).now([id]);
  return now;
});
const stateOf = (id: AttachmentId) => Effect.map(nowOf(id), (now) => now?.state);
const read = Effect.fnUntraced(function* (id: AttachmentId) {
  const file = yield* (yield* Attachments).open(id);
  return text(yield* Stream.mkUint8Array(ByteSource.content(file)));
});
const image = (name: string, content: string) => ({ name, mimeType: "image/png", bytes: utf8(content) });
/** As if it had come so long ago. */
const aged = Effect.fnUntraced(function* (ids: ReadonlyArray<AttachmentId>, by: Duration.Input) {
  const { attachments } = yield* rowsHere;
  for (const id of ids) {
    const createdAt = (attachments.get(id)?.createdAt ?? 0) - Duration.toMillis(by);
    changeIn(attachments, id, () => true, { createdAt });
  }
});

/** A file in a machine, and links to it. */
const machineWithFile = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const of = yield* folders();
  const scope = yield* bringProvider(of);
  const { box, projectId } = yield* awake(of);
  const path = `${(yield* made(of))[0]?.folder}/home/report.txt`;
  yield* fs.writeFileString(path, "first");
  const link = Effect.fnUntraced(function* () {
    const { mtime } = yield* fs.stat(path);
    const modifiedAt = mtime._tag === "Some" ? mtime.value.getTime() : 0;
    const file = { name: "report.txt", mimeType: "text/plain", size: 5, environment: box, path, modifiedAt };
    return (yield* (yield* Attachments).link(file, projectId)).id;
  });
  return { fs, of, scope, box, projectId, path, link };
});

layer(MachinesHere, { excludeTestServices: true, timeout: "1 minute" })("a file that was sent or saved", (it) => {
  it.effect("is there as it came, and once more for a message of another project", () =>
    Effect.gen(function* () {
      const attachments = yield* Attachments;
      const [{ id: projectId }, { id: other }] = [yield* projectIn(null), yield* projectIn(null)];
      const file = yield* add("tides.txt", "high at noon");
      expect(file).toMatchObject({ name: "tides.txt", mimeType: "text/plain", size: 12 });
      expect(yield* attachments.claim([file.id], projectId)).toEqual([file]);
      const again = yield* attachments.again(file.id);
      expect(again).toEqual({ ...file, id: again.id });
      expect(again.id).not.toBe(file.id);
      yield* attachments.claim([again.id], other);
      yield* attachments.removeAll(projectId);
      expect(yield* Effect.flip(attachments.get(file.id))).toMatchObject({ _tag: "NotFound" });
      expect(yield* read(again.id)).toBe("high at noon");
    }),
  );

  it.effect("belongs to the project of its message, in whose order it has its path, and to no other", () =>
    Effect.gen(function* () {
      const attachments = yield* Attachments;
      const [{ id: projectId }, { id: other }] = [yield* projectIn(null), yield* projectIn(null)];
      // The one that was added last is sent first.
      const [first, second] = [yield* add("tides.txt", "one"), yield* add("tides.txt", "two")];
      expect((yield* nowOf(first.id))?.path).toBeNull();
      yield* attachments.claim([second.id, first.id], projectId);
      expect([(yield* nowOf(first.id))?.path, (yield* nowOf(second.id))?.path]).toEqual([
        "/attachments/tides-2.txt",
        "/attachments/tides.txt",
      ]);
      expect(yield* Effect.flip(attachments.claim([first.id], other))).toMatchObject({
        _tag: "NotFound",
        entity: "Attachment",
      });
      expect((yield* attachments.list(projectId)).map(({ id }) => id)).toEqual([first.id, second.id]);
      expect(yield* attachments.list(other)).toEqual([]);
    }),
  );

  it.effect(
    "is forgotten after a day if it was never sent, but for one of a draft, and so is what never came whole",
    () =>
      Effect.gen(function* () {
        const [attachments, uploads, { texts, uploads: coming }] = [
          yield* Attachments,
          yield* Uploads,
          yield* rowsHere,
        ];
        const { id: projectId } = yield* projectIn(null);
        const [stray, fresh, drafted, sent] = [
          yield* add("stray"),
          yield* add("fresh"),
          yield* add("drafted"),
          yield* add("sent"),
        ];
        yield* attachments.claim([sent.id], projectId);
        texts.push(JSON.stringify({ document: null, files: [drafted] }));
        yield* aged([stray.id, drafted.id, sent.id], "25 hours");
        const left = Id.make(crypto.randomUUID());
        yield* uploads.begin(left, { name: "left", size: 100 });
        yield* uploads.write(left, 0, Stream.make(utf8("the beginning")));
        yield* attachments.tidy;
        expect(yield* uploads.get(left)).toMatchObject({ at: 13 });
        changeIn(coming, left, () => true, { usedAt: 0 });
        yield* attachments.tidy;
        expect(yield* Effect.flip(uploads.get(left))).toMatchObject({ _tag: "NotFound" });
        const there = yield* attachments.now([stray, fresh, drafted, sent].map(({ id }) => id));
        expect(new Set(there.map(({ id }) => id))).toEqual(new Set([fresh.id, drafted.id, sent.id]));
      }),
  );

  it.effect("goes when it is older than the settings say, but not where that is pinned, and keeps its path", () =>
    Effect.gen(function* () {
      const [attachments, { pinned }] = [yield* Attachments, yield* rowsHere];
      const [{ id: projectId }, { id: other }] = [yield* projectIn(null), yield* projectIn(null)];
      pinned.add(other);
      const [old, late, kept] = [yield* add("old.txt", "one"), yield* add("old.txt", "two"), yield* add("kept.txt")];
      yield* attachments.claim([old.id, late.id], projectId);
      yield* attachments.claim([kept.id], other);
      yield* aged([old.id, kept.id], "31 days");
      const states = Effect.forEach([old.id, late.id, kept.id], stateOf);
      yield* attachments.tidy;
      expect(yield* states).toEqual(["Here", "Here", "Here"]);
      yield* saveSettings({ ...MANY, files: { keepDays: 30 } });
      yield* attachments.tidy;
      yield* saveSettings(MANY);
      expect(yield* states).toEqual(["Gone", "Here", "Here"]);
      expect(yield* Effect.flip(attachments.open(old.id))).toMatchObject({ _tag: "NotFound" });
      // The conversation speaks of it by that path.
      expect((yield* nowOf(late.id))?.path).toBe("/attachments/old-2.txt");
      // That its bytes are gone is known of another one too.
      expect(yield* stateOf((yield* attachments.again(old.id)).id)).toBe("Gone");
    }),
  );

  it.effect("is one image in its project however often calls show it, on the day of the first", () =>
    Effect.gen(function* () {
      const attachments = yield* Attachments;
      const { id: projectId } = yield* projectIn(null);
      const threadId = ThreadId.make(crypto.randomUUID());
      const by = (callId: string) => ({ threadId, callId: CallId.make(callId) });
      yield* attachments.see([image("pier.png", "pier"), image("boat.png", "boat")], projectId, by("one/c1"));
      yield* attachments.see([image("again.png", "pier")], projectId, by("one/c2"));
      const seen = yield* attachments.seenBy(threadId, CallId.make("one"));
      expect([...seen].map(([callId, images]) => [callId, images.map(({ name }) => name)])).toEqual([
        ["one/c1", ["pier.png", "boat.png"]],
        ["one/c2", ["pier.png"]],
      ]);
      const all = yield* attachments.list(projectId);
      expect(all.map(({ name }) => name)).toEqual(["boat.png", "pier.png"]);
      expect(all[0]?.seenOn).toMatch(/^\d{4}-\d\d-\d\d$/);
      expect((yield* nowOf(all[0]?.id ?? Id.make("none")))?.path).toBe(`/attachments/seen/${all[0]?.seenOn}/boat.png`);
    }),
  );
});

layer(MachinesHere, { excludeTestServices: true, timeout: "1 minute" })("a link to a file", (it) => {
  it.effect("says what became of the file, and opens what is there now", () =>
    Effect.gen(function* () {
      const { fs, box, path, link } = yield* machineWithFile;
      const id = yield* link();
      expect([yield* stateOf(id), yield* read(id)]).toEqual(["Here", "first"]);
      const { version } = yield* (yield* Attachments).open(id);
      yield* fs.writeFileString(path, "second one");
      expect([yield* stateOf(id), yield* read(id)]).toEqual(["Changed", "second one"]);
      expect((yield* (yield* Attachments).open(id)).version).not.toBe(version);
      yield* fs.remove(path);
      expect([yield* stateOf(id), yield* Effect.flip(read(id))]).toMatchObject(["Gone", { _tag: "NotFound" }]);
      yield* fs.writeFileString(path, "back");
      (yield* rowsHere).environments.delete(box.id);
      // It can still be said where it was.
      expect(yield* nowOf(id)).toMatchObject({
        state: "Gone",
        path: null,
        link: { environmentId: null, environment: box.name, path },
      });
      expect(yield* Effect.flip(read(id))).toMatchObject({ _tag: "NotFound" });
    }),
  );

  it.effect("becomes a copy, which stays when the file goes, and counts its age from then", () =>
    Effect.gen(function* () {
      const attachments = yield* Attachments;
      const { fs, projectId, path, link } = yield* machineWithFile;
      const [id, other] = [yield* link(), yield* link()];
      yield* aged([id], "31 days");
      yield* attachments.keep(id);
      // Nothing is changed by keeping it once more, whatever is there by then.
      yield* fs.writeFileString(path, "another");
      yield* attachments.keep(id);
      const forAnother = yield* attachments.again(other);
      yield* fs.remove(path);
      yield* saveSettings({ ...MANY, files: { keepDays: 30 } });
      yield* attachments.tidy;
      yield* saveSettings(MANY);
      // The path that it would have had from the beginning.
      expect(yield* nowOf(id)).toMatchObject({ state: "Here", link: null, path: "/attachments/report.txt" });
      expect([yield* read(id), yield* read(forAnother.id)]).toEqual(["first", "another"]);
      expect(forAnother.size).toBe(7);
      expect(yield* stateOf(other)).toBe("Gone");
      expect((yield* attachments.list(projectId)).map(({ isStored }) => isStored)).toEqual([false, true]);
    }),
  );

  it.effect("wakes nothing for a look, and says that its machine sleeps, is away or was deleted", () =>
    Effect.gen(function* () {
      const machines = yield* Machines;
      const { of, scope, box, link } = yield* machineWithFile;
      const id = yield* link();
      const state = stateOf(id);
      expect(yield* state).toBe("Here");
      yield* machines.update(box.id, { wanted: "cold" });
      yield* arrived(box.id, "cold");
      expect(yield* state).toBe("Asleep");
      expect(yield* Effect.flip(read(id))).toMatchObject({
        _tag: "EnvironmentUnavailable",
        reason: { _tag: "Asleep" },
      });
      expect(yield* machine(box.id)).toMatchObject({ state: "cold", wanted: "cold" });
      yield* machines.update(box.id, { wanted: "hot" });
      yield* arrived(box.id, "hot");
      expect(yield* state).toBe("Here");
      yield* Scope.close(scope, Exit.void);
      expect(yield* state).toBe("Away");
      yield* bringProvider(of);
      yield* state.pipe(waitUntil("the machine to be back", (now) => now === "Here"));
      yield* machines.remove(box.id);
      yield* arrived(box.id, "deleted");
      expect(yield* state).toBe("Gone");
    }),
  );
});

const unused = Effect.die(new Error("Nobody asks for it here"));
/** A place where such a file is, in an environment or in what the project keeps. */
const placeWith = (content: Uint8Array, copies: CopyRule, environment?: Environment): Place => ({
  name: environment?.name ?? "workspace",
  copies,
  openFile: (path) =>
    Effect.succeed({
      ...ByteSource.fromBytes(content),
      ...(environment === undefined ? {} : { at: { environment, path, modifiedAt: 0 } }),
    }),
  isWholeComputer: false,
  canBeUsed: Effect.void,
  look: () => unused,
  open: unused,
  writeFile: () => unused,
  filesAt: () => unused,
  makeExecutable: () => unused,
  gives: [],
  begun: () => unused,
  run: () => unused,
});

const WithCalls = Layer.merge(MachinesHere, SentCallsTest);
layer(WithCalls, { excludeTestServices: true, timeout: "1 minute" })("a file that an agent shows", (it) => {
  it.effect("can resume before opening the file without showing a second attachment on replay", () =>
    Effect.gen(function* () {
      const { id: projectId } = yield* projectIn(null);
      const threadId = ThreadId.make(crypto.randomUUID());
      const callId = CallId.make("save");
      const tools = yield* makeFileTools({
        thread: { id: threadId, projectId },
        place: () => Effect.succeed(placeWith(utf8("high"), "always")),
      });
      const tool = yield* Effect.fromNullishOr(tools.find((one) => one.name === "save_attachment"));
      const save = Tool.answerOf(tool, { path: "tide" }, { callId, resumes: () => true });
      yield* save;
      yield* save;
      expect(yield* (yield* Attachments).savedBy(threadId, callId)).toHaveLength(1);
      expect(tool.resumable).toBe(true);
    }),
  );

  it.effect("is copied or linked to as the settings and its environment say, and always copied from the project", () =>
    Effect.gen(function* () {
      const attachments = yield* Attachments;
      const { box, projectId } = yield* machineWithFile;
      const threadId = ThreadId.make(crypto.randomUUID());
      let calls = 0;
      const show = Effect.fnUntraced(function* (place: Place, name = "large.log") {
        const callId = CallId.make(`call-${(calls += 1)}`);
        const tools = yield* makeFileTools({
          thread: { id: threadId, projectId },
          place: () => Effect.succeed(place),
        });
        const tool = yield* Effect.orDie(Effect.fromNullishOr(tools.find((one) => one.name === "save_attachment")));
        const { output } = yield* Tool.answerOf(tool, { path: `/srv/${name}` }, { callId, resumes: () => false });
        const [saved] = yield* attachments.savedBy(threadId, callId);
        const link = saved === undefined ? undefined : (yield* attachments.get(saved.id)).link;
        return [output.text, saved?.size, link?.path];
      });
      const [large, small] = [new Uint8Array(11 * MB), utf8("small")];
      const linked = `Linked large.log. It is read from ${box.name} when the person opens it, so leave it there`;
      expect(yield* show(placeWith(large, "bySize", box))).toEqual([linked, 11 * MB, "/srv/large.log"]);
      expect(yield* show(placeWith(small, "bySize", box), "small.log")).toEqual(["Saved small.log", 5, undefined]);
      expect(yield* show(placeWith(small, "never", box))).toEqual([linked, 5, "/srv/large.log"]);
      yield* saveSettings({ ...MANY, files: { copyUpToMb: 11 } });
      expect(yield* show(placeWith(large, "bySize", box))).toEqual(["Saved large.log", 11 * MB, undefined]);
      yield* saveSettings({ ...MANY, files: { copyUpToMb: 0 } });
      expect(yield* show(placeWith(small, "bySize", box))).toEqual([linked, 5, "/srv/large.log"]);
      expect(yield* show(placeWith(small, "bySize"))).toEqual(["Saved large.log", 5, undefined]);
      expect(yield* show(placeWith(large, "always", box))).toEqual(["Saved large.log", 11 * MB, undefined]);
      yield* saveSettings(MANY);
    }),
  );
});
