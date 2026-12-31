import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Stream from "effect/Stream";
import * as Tar from "effect/encoding/Tar";
import * as Zip from "effect/encoding/Zip";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { unpackProgram } from "./unpackProgram.ts";

const built = (words: string) => new Uint8Array([0x7f, 0x45, 0x4c, 0x46, ...new TextEncoder().encode(words)]);
const ROWER = built("rows");

const tarOf = (files: Readonly<Record<string, string | Uint8Array>>) =>
  Stream.fromIterable(Object.entries(files)).pipe(
    Stream.map(([path, content]) => Tar.file(path, content)),
    Stream.pipeThroughChannel(Tar.encode()),
    Stream.mkUint8Array,
  );
const zipOf = (files: Readonly<Record<string, string | Uint8Array>>) =>
  Stream.fromIterable(Object.entries(files)).pipe(
    Stream.map(([path, content]) => Zip.file(path, content)),
    Stream.pipeThroughChannel(Zip.encode()),
    Stream.mkUint8Array,
  );

/** What comes out of a file with these bytes, after a tool has packed it. */
const unpacked = Effect.fnUntraced(function* (bytes: Uint8Array, tool?: "gzip" | "xz") {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const folder = yield* fs.makeTempDirectoryScoped();
  yield* fs.writeFile(`${folder}/archive`, bytes);
  if (tool !== undefined) {
    yield* spawner.exitCode(ChildProcess.make(tool, ["--suffix", ".packed", `${folder}/archive`]));
    yield* fs.rename(`${folder}/archive.packed`, `${folder}/archive`);
  }
  return new Uint8Array(yield* fs.readFile(yield* unpackProgram(`${folder}/archive`, folder, "rower")));
}, Effect.scoped);

const words = (bytes: Uint8Array) => Effect.map(Effect.flip(unpacked(bytes)), ({ message }) => message);

layer(NodeServices.layer)((it) => {
  it.effect("has the program out of each kind of archive, and as it stands there itself", () =>
    Effect.gen(function* () {
      const files = {
        "rower-1.0/README.md": "# Rower",
        "rower-1.0/bin/rower": ROWER,
        "rower-1.0/bin/helm": built("no"),
      };
      const all = [
        unpacked(yield* tarOf(files), "gzip"),
        unpacked(yield* tarOf(files), "xz"),
        unpacked(yield* tarOf(files)),
        unpacked(yield* zipOf(files)),
        unpacked(ROWER, "gzip"),
        unpacked(ROWER),
      ];
      expect(yield* Effect.all(all)).toEqual(all.map(() => ROWER));
    }),
  );

  it.effect("finds it under another name if there is only one, and a script by its name alone", () =>
    Effect.gen(function* () {
      expect(yield* unpacked(yield* tarOf({ LICENSE: "MIT", "boat-linux": ROWER }))).toEqual(ROWER);
      expect(yield* unpacked(yield* zipOf({ "rower-linux-x64": ROWER, helm: built("no") }))).toEqual(ROWER);
      const script = "#!/bin/sh\necho rows\n";
      const found = yield* unpacked(yield* tarOf({ "install.sh": "#!/bin/sh\n", rower: script }));
      expect(new TextDecoder().decode(found)).toBe(script);
    }),
  );

  it.effect("says what is wrong with a file that has none", () =>
    Effect.gen(function* () {
      expect(yield* words(yield* tarOf({ one: built("a"), two: built("b") }))).toContain("no program called rower");
      expect(yield* words(new TextEncoder().encode("<html>Sign in</html>"))).toBe("The file is no program.");
      expect(yield* words((yield* zipOf({ rower: ROWER })).slice(0, 20))).toContain("can't be unpacked");
      expect(yield* words(new Uint8Array([0x1f, 0x8b, 1, 2, 3]))).toContain("can't be unpacked");
    }),
  );
});
