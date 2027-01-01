import type { FilePlace, NamedFile } from "@loft/domain/FilePlace";
import { markOfText } from "@loft/domain/FilePlace";
import { RepositoryId } from "@loft/domain/Repository";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as ByteSource from "@loft/utils/ByteSource";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as HttpRouter from "effect/http/HttpRouter";

import { PlaceFiles } from "../src/files/PlaceFiles.ts";
import { fileRoutes } from "../src/files/routes.ts";
import { Folders } from "../src/folders/Folders.ts";
import { Machines } from "../src/machines/Machines.ts";
import {
  arrived,
  awake,
  bringProvider,
  endMachines,
  folders,
  inside,
  machine,
  made,
} from "./support/kits/machinery.ts";
import { attachTo, checkoutHere, keepFor, placeAt, PlacesHere, working } from "./support/kits/placesHere.ts";
import { folderHere, localIn } from "./support/kits/terminalsHere.ts";

endMachines();

const read = Effect.fnUntraced(function* (...asked: Parameters<PlaceFiles["Service"]["open"]>) {
  const file = yield* (yield* PlaceFiles).open(...asked);
  return yield* Stream.mkUint8Array(ByteSource.content(file));
});

const named = (entries: ReadonlyArray<{ name: string; kind: string; isIgnored: boolean }>) =>
  entries.map(({ name, kind, isIgnored }) => `${kind} ${name}${isIgnored ? " ignored" : ""}`).toSorted();
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

layer(PlacesHere, { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("shows the folders of a repository one by one, with what git leaves out", () =>
    Effect.gen(function* () {
      const { fs, root, write, projectId, place } = yield* checkoutHere;
      // Git would refuse this for how it begins, if it were asked for more than a name.
      yield* write(":!name.log", "x\n");
      yield* fs.symlink(`${root}/src/parts`, `${root}/linked`);
      yield* fs.symlink(`${root}/nowhere`, `${root}/broken`);
      const files = yield* PlaceFiles;
      const seen = {
        top: yield* files.folder(projectId, place, ""),
        src: yield* files.folder(projectId, place, "src"),
        linked: yield* files.folder(projectId, place, "linked"),
        gone: yield* Effect.flip(files.folder(projectId, place, "nowhere")),
      };
      expect(named(seen.top.entries)).toEqual([
        "directory dist ignored",
        "directory linked",
        "directory src",
        "file .gitignore",
        "file :!name.log ignored",
        "file broken",
      ]);
      expect(named(seen.src.entries)).toEqual([
        "directory parts",
        "file :odd [1] name.log ignored",
        "file own.ts ignored",
        "file page.ts",
      ]);
      expect(named(seen.linked.entries)).toEqual(["file header.ts"]);
      expect(seen.top.isCut).toBe(false);
      expect(seen.gone._tag).toBe("FileUnreadable");
    }),
  );

  it.effect("writes what a person made of a file in place, and never over what somebody else has made of it", () =>
    Effect.gen(function* () {
      const { fs, root, write, projectId, place } = yield* checkoutHere;
      const { save } = yield* PlaceFiles;
      yield* write("run.sh", "\uFEFFone\r\ntwo");
      yield* fs.chmod(`${root}/run.sh`, 0o750);
      yield* fs.symlink(`${root}/run.sh`, `${root}/link.sh`);
      const edited = { before: markOfText("one\r\ntwo"), text: "one\r\n2" };
      yield* save(projectId, place, "link.sh", edited);
      // As when the connection was lost before the answer came.
      yield* save(projectId, place, "link.sh", edited);
      const { mode } = yield* fs.stat(`${root}/run.sh`);
      const refused = yield* Effect.flip(
        save(projectId, place, "run.sh", { before: markOfText("one\r\ntwo"), text: "three" }),
      );
      const isThere = yield* Effect.flip(save(projectId, place, "run.sh", { before: null, text: "new" }));
      yield* save(projectId, place, "new/note.txt", { before: null, text: "new\n" });
      const isGone = yield* Effect.flip(save(projectId, place, "gone.txt", { before: markOfText("old"), text: "new" }));
      const outside = yield* Effect.flip(save(projectId, place, "../out.txt", { before: null, text: "" }));
      expect([...(yield* fs.readFile(`${root}/run.sh`))]).toEqual([...new TextEncoder().encode("\uFEFFone\r\n2")]);
      expect(yield* fs.readLink(`${root}/link.sh`)).toBe(`${root}/run.sh`);
      expect(mode & 0o777).toBe(0o750);
      expect(yield* fs.readFileString(`${root}/new/note.txt`)).toBe("new\n");
      expect([refused, isThere, isGone, outside].map(({ _tag }) => _tag)).toEqual([
        "FileMovedOn",
        "FileMovedOn",
        "FileMovedOn",
        "FileUnreadable",
      ]);
    }),
  );

  it.effect("serves a folder without git as it is", () =>
    Effect.gen(function* () {
      const env = yield* localIn(yield* folderHere);
      const fs = yield* FileSystem.FileSystem;
      const root = `${env.cwd}/papers`;
      yield* fs.makeDirectory(`${root}/letters`, { recursive: true });
      yield* fs.writeFileString(`${root}/letters/first.md`, "dear\n");
      const projectId = yield* working(env);
      const place = yield* placeAt(projectId, env, root);
      const files = yield* PlaceFiles;
      const seen = {
        place,
        top: named((yield* files.folder(projectId, place, "")).entries),
        text: text(yield* read(projectId, place, "letters/first.md")),
        found: (yield* files
          .find(projectId, place, "first")
          .pipe(waitUntil("all files that match", ({ isWhole }) => isWhole))).paths,
        called: yield* files.named(projectId, { name: "first.md" }),
      };
      expect(seen.top).toEqual(["directory letters"]);
      expect(seen.text).toBe("dear\n");
      expect(seen.found).toEqual(["letters/first.md"]);
      expect(seen.called).toEqual({ place: seen.place, path: "letters/first.md" });
    }),
  );

  it.effect("lists only a part of a folder that is too large", () =>
    Effect.gen(function* () {
      const { fs, root, write, projectId, place } = yield* checkoutHere;
      yield* fs.makeDirectory(`${root}/many`);
      yield* Effect.forEach(
        Array.from({ length: 2001 }, (_, index) => `many/${index}`),
        (path) => write(path, ""),
        { concurrency: 50 },
      );
      const { entries, isCut } = yield* (yield* PlaceFiles).folder(projectId, place, "many");
      expect([entries.length, isCut]).toEqual([2000, true]);
    }),
  );

  it.effect("reads a file, says when it is gone, and leads nowhere else", () =>
    Effect.gen(function* () {
      const { fs, root, projectId, place } = yield* checkoutHere;
      const { stat, folder } = yield* PlaceFiles;
      const before = yield* stat(projectId, place, "src/page.ts");
      const content = text(yield* read(projectId, place, "src/page.ts"));
      yield* fs.remove(`${root}/src/page.ts`);
      yield* fs.writeFile(`${root}/large`, new Uint8Array(20 * 1024 * 1024 + 1));
      yield* fs.symlink(`${root}/large`, `${root}/small`);
      const outside = ["../secret", "src/../../secret", "/etc/hosts", String.raw`..\secret`, "C:/secret"];
      const seen = {
        before,
        content,
        after: yield* stat(projectId, place, "src/page.ts"),
        large: (yield* read(projectId, place, "small")).length,
        aFolder: yield* Effect.flip(read(projectId, place, "src")),
        outside: yield* Effect.forEach(outside, (path) =>
          Effect.all([
            Effect.flip(read(projectId, place, path)),
            Effect.flip(stat(projectId, place, path)),
            Effect.flip(folder(projectId, place, path)),
          ]),
        ),
      };
      expect(seen.before).toMatchObject({ name: "page.ts", kind: "file", size: 5 });
      expect(seen.content).toBe("page\n");
      expect(seen.after).toBeNull();
      // As a whole, and through a link.
      expect(seen.large).toBe(20 * 1024 * 1024 + 1);
      expect(seen.aFolder._tag).toBe("FileUnreadable");
      expect(new Set(seen.outside.flat().map(({ message }) => message))).toEqual(
        new Set(["This path isn't in the folder"]),
      );
    }),
  );

  it.effect("shows a project only the places that it has", () =>
    Effect.gen(function* () {
      const { env, projectId, place } = yield* checkoutHere;
      const stranger = yield* working();
      const { folder, find, stat } = yield* PlaceFiles;
      const home: FilePlace = { _tag: "Environment", environmentId: env.id };
      const foreign = [
        yield* Effect.flip(folder(stranger, place, "")),
        yield* Effect.flip(read(stranger, place, "src/page.ts")),
        yield* Effect.flip(find(stranger, place, "page")),
        yield* Effect.flip(stat(stranger, home, ".profile")),
      ];
      yield* attachTo(projectId);
      const seen = [...foreign, yield* Effect.flip(folder(projectId, place, ""))];
      expect(seen.map(({ _tag }) => _tag)).toEqual(Array.from({ length: 5 }, () => "NotFound"));
    }),
  );

  it.effect("finds files by their names, but not those that git leaves out", () =>
    Effect.gen(function* () {
      const { projectId, place } = yield* checkoutHere;
      const { find } = yield* PlaceFiles;
      const all = (query: string) =>
        find(projectId, place, query).pipe(waitUntil(`all files that match ${query}`, ({ isWhole }) => isWhole));
      const found = { page: yield* all("page"), inFolder: yield* all("parts header"), none: yield* all("zzzz") };
      expect(found.page.paths).toEqual(["src/page.ts"]);
      expect(found.inFolder.paths).toEqual(["src/parts/header.ts"]);
      expect(found.none.paths).toEqual([]);
    }),
  );

  it.effect("shows the home folder of an environment, and wakes none for a look", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { box } = yield* awake(of);
      const projectId = yield* working(box);
      yield* inside(of, box, "mkdir -p notes && echo hi > notes/plan.md");
      const { folder, stat, find } = yield* PlaceFiles;
      const home: FilePlace = { _tag: "Environment", environmentId: box.id };
      const before = {
        names: (yield* folder(projectId, home, "")).entries.map(({ name }) => name),
        text: text(yield* read(projectId, home, "notes/plan.md")),
      };
      yield* (yield* Machines).update(box.id, { wanted: "cold" });
      yield* arrived(box.id, "cold");
      const looks = [
        yield* Effect.flip(folder(projectId, home, "")),
        yield* Effect.flip(read(projectId, home, "notes/plan.md")),
        yield* Effect.flip(stat(projectId, home, "notes/plan.md")),
        yield* Effect.flip(find(projectId, home, "plan")),
        yield* Effect.flip((yield* Folders).lookIn(box.id, "~")),
      ];
      const known = yield* (yield* Folders).known(box.id);
      const seen = { before, looks, known, machine: yield* machine(box.id), made: yield* made(of) };
      expect(seen.before.names).toContain("notes");
      expect(seen.before.text).toBe("hi\n");
      expect(seen.looks).toMatchObject(Array.from({ length: 5 }, () => ({ reason: { _tag: "Asleep" } })));
      expect(seen.known).toEqual([]);
      expect(seen.machine).toMatchObject({ state: "cold", wanted: "cold" });
      expect(seen.made).toMatchObject([{ asleep: true }]);
    }),
  );

  it.effect("knows the file that somebody has named, from where they were", () =>
    Effect.gen(function* () {
      const { env, fs, root, write, projectId, place } = yield* checkoutHere;
      yield* fs.makeDirectory(`${root}/docs`);
      yield* write("docs/page.ts", "another\n");
      yield* keepFor(projectId, "/workspace/notes.md");
      const files = yield* PlaceFiles;
      const path = (file: NamedFile) => Effect.map(files.named(projectId, file), (found) => found?.path);
      const seen = {
        place,
        fromTheTop: yield* files.named(projectId, { name: "src/page.ts" }),
        whole: yield* path({ name: `${root}/src/parts/../page.ts` }),
        fromAFolder: yield* path({ name: "../docs/page.ts", at: env.name, from: `${root}/src` }),
        onlyOne: yield* path({ name: "header.ts" }),
        severalOnes: yield* path({ name: "page.ts" }),
        partOfOne: yield* path({ name: "eader.ts" }),
        kept: yield* files.named(projectId, { name: "notes.md" }),
        keptOnly: yield* path({ name: "src/page.ts", at: "workspace" }),
        aFolder: yield* path({ name: "src/parts" }),
        gone: yield* path({ name: "src/gone.ts" }),
        outside: yield* path({ name: "/etc/hosts" }),
      };
      expect(seen.fromTheTop).toEqual({ place: seen.place, path: "src/page.ts" });
      expect(seen.whole).toBe("src/page.ts");
      expect(seen.fromAFolder).toBe("docs/page.ts");
      expect(seen.onlyOne).toBe("src/parts/header.ts");
      expect(seen.severalOnes).toBeUndefined();
      expect(seen.partOfOne).toBeUndefined();
      expect(seen.kept).toEqual({ place: null, path: "/workspace/notes.md" });
      expect([seen.keptOnly, seen.aFolder, seen.gone, seen.outside]).toEqual([
        undefined,
        undefined,
        undefined,
        undefined,
      ]);
    }),
  );

  it.effect("hands over the bytes of a file over HTTP, and never as a page of its own", () =>
    Effect.gen(function* () {
      const { projectId, place, write } = yield* checkoutHere;
      yield* write("page.html", "<b>hi</b>");
      const services = yield* Effect.context<Layer.Success<typeof PlacesHere>>();
      const { handler, dispose } = HttpRouter.toWebHandler(
        fileRoutes.pipe(Layer.provide(Layer.succeedContext(services))),
        { disableLogger: true },
      );
      yield* Effect.addFinalizer(() => Effect.promise(dispose));
      const get = (repository: string, path: string) => {
        const search = new URLSearchParams({ repository, path }).toString();
        return Effect.promise(() =>
          handler(new Request(`http://loft.test/api/projects/${projectId}/file?${search}`), services),
        );
      };
      const own = place.repositoryId;
      const page = yield* get(own, "page.html");
      expect([page.status, yield* Effect.promise(() => page.text())]).toEqual([200, "<b>hi</b>"]);
      expect(Object.fromEntries(page.headers)).toMatchObject({
        "content-type": "application/octet-stream",
        "content-security-policy": "default-src 'none'; sandbox",
      });
      const refused = [
        yield* get(own, "gone.html"),
        yield* get(own, "../page.html"),
        yield* get(RepositoryId.make(crypto.randomUUID()), "page.html"),
      ];
      expect(refused.map(({ status }) => status)).toEqual([409, 409, 404]);
    }),
  );
});
