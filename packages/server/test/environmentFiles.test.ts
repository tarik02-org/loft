import * as ByteSource from "@loft/utils/ByteSource";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { expect, layer } from "@effect/vitest";

import { EnvironmentFiles } from "../src/environments/EnvironmentFiles.ts";
import { MachinesHere } from "./support/kits/machinesHere.ts";
import { localHere } from "./support/kits/terminalsHere.ts";

/** More than is written in one go. */
const LARGE = 3 * 1024 * 1024;

layer(MachinesHere, { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect(
    "writes a large file to what a link leads to, and puts none in the place of a link that leads nowhere",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { writeFile } = yield* EnvironmentFiles;
        const env = yield* localHere;
        const at = (name: string) => `${env.cwd}/${name}`;
        const bytes = ByteSource.fromBytes(new Uint8Array(LARGE));
        yield* fs.writeFileString(at("there"), "before");
        yield* fs.symlink(at("there"), at("link"));
        yield* fs.symlink(at("nowhere/file"), at("dangling"));
        yield* writeFile(env, at("link"), bytes);
        yield* writeFile(env, at("new"), bytes);
        const refused = yield* Effect.flip(writeFile(env, at("dangling"), bytes));
        const sizeOf = (name: string) => Effect.map(fs.stat(at(name)), ({ size }) => Number(size));
        const seen = {
          refused: refused._tag,
          links: [yield* fs.readLink(at("link")), yield* fs.readLink(at("dangling"))],
          sizes: [yield* sizeOf("there"), yield* sizeOf("new")],
          names: (yield* fs.readDirectory(env.cwd)).toSorted(),
          expected: [at("there"), at("nowhere/file")],
        };
        expect(seen.refused).toBe("FileFailed");
        expect(seen.links).toEqual(seen.expected);
        expect(seen.sizes).toEqual([LARGE, LARGE]);
        expect(seen.names).toEqual(["dangling", "link", "new", "there"]);
      }),
  );

  it.effect("lets the same people read a file as before, however large what takes its place is", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { writeFile } = yield* EnvironmentFiles;
      const env = yield* localHere;
      const modes = yield* Effect.forEach([1000, LARGE], (size) =>
        Effect.gen(function* () {
          const path = `${env.cwd}/of ${size}`;
          yield* fs.writeFileString(path, "before");
          yield* fs.chmod(path, 0o700);
          yield* writeFile(env, path, ByteSource.fromBytes(new Uint8Array(size)));
          const { mode, size: written } = yield* fs.stat(path);
          return [Number(written), mode & 0o777];
        }),
      );
      expect(modes).toEqual([
        [1000, 0o700],
        [LARGE, 0o700],
      ]);
    }),
  );
});
