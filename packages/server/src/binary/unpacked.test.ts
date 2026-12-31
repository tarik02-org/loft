import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Zip from "effect/encoding/Zip";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { expect, it } from "@effect/vitest";

import { unpacked } from "./unpacked.ts";

const run = <A, E>(effect: Effect.Effect<A, E, NodeServices.NodeServices | Scope.Scope>) =>
  effect.pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const archiveOf = (files: Readonly<Record<string, string>>) =>
  Stream.fromIterable(Object.entries(files)).pipe(
    Stream.map(([path, text]) => Zip.file(path, text)),
    Stream.pipeThroughChannel(Zip.encode()),
    Stream.mkUint8Array,
  );

/** A data folder, and starts of binaries on it by any process. */
const machine = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const programs = `${yield* fs.makeTempDirectoryScoped()}/program`;
  const start = Effect.fnUntraced(function* (id: string, pid: number) {
    return yield* unpacked({
      id,
      pid,
      programs,
      archive: yield* archiveOf({ "server/server.mjs": id, "bin/tool": "" }),
    });
  });
  const versions = Effect.map(fs.readDirectory(programs), (names) =>
    names.filter((name) => !name.includes(".")).toSorted(),
  );
  return { fs, programs, start, versions };
});

/** A process that runs until the test ends. */
const running = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  return (yield* spawner.spawn(ChildProcess.make("sleep", ["600"]))).pid;
});

/** The ID of a process that has ended. */
const ended = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const { pid, exitCode } = yield* spawner.spawn(ChildProcess.make("true"));
  yield* exitCode;
  return pid;
});

it.live("unpacks the bundle of a binary once, with its programs as programs", () =>
  run(
    Effect.gen(function* () {
      const { fs, start } = yield* machine;
      const folder = yield* start("one", yield* ended);
      expect(yield* fs.readFileString(`${folder}/server/server.mjs`)).toBe("one");
      expect((yield* fs.stat(`${folder}/bin/tool`)).mode & 0o111).toBe(0o111);

      yield* fs.writeFileString(`${folder}/server/server.mjs`, "still here");
      expect(yield* start("one", yield* running)).toBe(folder);
      expect(yield* fs.readFileString(`${folder}/server/server.mjs`)).toBe("still here");
    }),
  ),
);

it.live("deletes other versions, but not one that a process runs from", () =>
  run(
    Effect.gen(function* () {
      const { start, versions } = yield* machine;
      yield* start("left", yield* ended);
      yield* start("used", yield* running);
      expect(yield* versions).toEqual(["used"]);
      yield* start("new", yield* running);
      expect(yield* versions).toEqual(["new", "used"]);
    }),
  ),
);

it.live("takes a process that had its own ID before for one that ended", () =>
  run(
    Effect.gen(function* () {
      const { start, versions } = yield* machine;
      const pid = yield* running;
      yield* start("before", pid);
      yield* start("after", pid);
      expect(yield* versions).toEqual(["after"]);
    }),
  ),
);

it.live("starts after one that was cut off, and leaves nothing of it", () =>
  run(
    Effect.gen(function* () {
      const { fs, programs, start } = yield* machine;
      const pid = yield* ended;
      yield* fs.makeDirectory(`${programs}/one.${pid}.half/unpacked/server`, { recursive: true });
      yield* fs.writeFileString(`${programs}/one.${pid}`, "");
      yield* fs.writeFileString(`${programs}/lock`, "");
      yield* fs.utimes(`${programs}/lock`, new Date(0), new Date(0));

      const own = yield* running;
      const folder = yield* start("one", own);
      expect(yield* fs.readFileString(`${folder}/server/server.mjs`)).toBe("one");
      expect((yield* fs.readDirectory(programs)).toSorted()).toEqual(["one", `one.${own}`]);
    }),
  ),
);

it.live("lets several start at once", () =>
  run(
    Effect.gen(function* () {
      const { fs, programs, start } = yield* machine;
      const pids = yield* Effect.all([running, running, running, running]);
      const folders = yield* Effect.forEach(pids, (pid) => start("one", pid), { concurrency: "unbounded" });
      expect(new Set(folders).size).toBe(1);
      expect(yield* fs.readFileString(`${folders[0]}/server/server.mjs`)).toBe("one");
      expect((yield* fs.readDirectory(programs)).toSorted()).toEqual(
        ["one", ...pids.map((pid) => `one.${pid}`)].toSorted(),
      );
    }),
  ),
);
