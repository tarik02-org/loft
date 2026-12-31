import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Stream from "effect/Stream";
import * as Zip from "effect/encoding/Zip";

import { readArchive } from "../src/skills/archive.ts";
import { makeRepository } from "@loft/utils/testing/gitServer";
import { utf8 } from "./support/plain.ts";

const kindsIn = Effect.fnUntraced(function* (archive: Uint8Array) {
  const { entries } = yield* readArchive(archive);
  return Object.fromEntries(
    entries.map(({ path, kind, isExecutable }) => [path, kind === "file" && isExecutable ? "program" : kind]),
  );
});

layer(NodeServices.layer)("an archive that somebody uploads", (it) => {
  it.effect("has programs that stay programs, and links that are told as such", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const repository = yield* makeRepository();
      yield* repository.commit({
        "packed/SKILL.md": "text",
        "packed/run": { program: "echo" },
        "packed/out": { link: "../../secret" },
      });
      yield* repository.git("archive", "--format=zip", "--output=all.zip", "HEAD");
      const archive = yield* fs.readFile(`${repository.folder}/all.zip`);
      const tree = yield* readArchive(archive);
      const link = tree.entries.find(({ kind }) => kind === "link")?.id ?? "";
      expect(yield* kindsIn(archive)).toEqual({
        "packed/SKILL.md": "file",
        "packed/run": "program",
        "packed/out": "link",
      });
      expect(new TextDecoder().decode((yield* tree.read([link])).get(link))).toBe("../../secret");
    }),
  );

  it.effect("is told as it is written, without what a Mac puts beside files", () =>
    Effect.gen(function* () {
      const archive = yield* Stream.make(
        Zip.file("up/SKILL.md", "one"),
        Zip.file("up/../../etc/passwd", "x"),
        Zip.file("up/by-its-line", "#!/bin/sh\necho"),
        Zip.file("up/.DS_Store", "x"),
        Zip.file("__MACOSX/up/._SKILL.md", "x"),
      ).pipe(Stream.pipeThroughChannel(Zip.encode()), Stream.runCollect);
      const noZip = yield* Effect.flip(readArchive(utf8("not a zip")));
      expect(yield* kindsIn(Buffer.concat([...archive]))).toEqual({
        "up/SKILL.md": "file",
        "up/../../etc/passwd": "file",
        "up/by-its-line": "program",
      });
      expect(noZip.message).toContain("can't be read");
    }),
  );
});
