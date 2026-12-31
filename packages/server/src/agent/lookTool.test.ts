import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Result from "effect/Result";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { lookCommand } from "./lookTool.ts";

/** Whoever a repository belongs to could have set these, each of which has Git run a program or write something. */
const TRAPS = [
  ["core.fsmonitor", "touch fsmonitor; false"],
  ["core.pager", "touch pager"],
  ["diff.external", "touch external"],
  ["diff.trap.textconv", "touch textconv; cat"],
  ["log.showSignature", "true"],
  ["gpg.program", "touch gpg"],
  ["color.ui", "always"],
] as const;

/** A repository with two commits, a file that is new, and one that it ignores. */
const repository = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "loft-look-" });
  const write = (name: string, text: string) => fs.writeFileString(`${cwd}/${name}`, text);
  const run = ([program = "", ...args]: ReadonlyArray<string>) =>
    spawner.string(ChildProcess.make(program, args, { cwd, extendEnv: true }));
  const commit = (message: string) =>
    Effect.andThen(
      run(["git", "add", "."]),
      run(["git", "-c", "user.name=Mira", "-c", "user.email=mira@harbour.example", "commit", "-qm", message]),
    );
  yield* run(["git", "init", "-qb", "main"]);
  yield* write(".gitignore", ".env\n");
  yield* write(".gitattributes", "*.txt diff=trap\n");
  yield* write("tide.txt", "six\n");
  yield* commit("the first tide");
  yield* write("tide.txt", "six\nseven\n");
  yield* commit("one more");
  yield* write(".env", "six s3cret\n");
  yield* write("припливи.txt", "six more\n");
  yield* write("tide.txt", "six\nseven\neight\n");
  yield* Effect.forEach(TRAPS, ([name, value]) => run(["git", "config", name, value]), { discard: true });
  return {
    look: (what: Parameters<typeof lookCommand>[0]) =>
      Effect.flatMap(Effect.fromResult(lookCommand(what)), (argv) => run(argv)),
    names: fs.readDirectory(cwd),
  };
});
const linesOf = (text: string) => text.trimEnd().split("\n").toSorted();

layer(NodeServices.layer)("a look at a repository", (it) => {
  it.effect("has files that are new, and none that Git ignores", () =>
    Effect.gen(function* () {
      const { look } = yield* repository;
      expect(linesOf(yield* look({ for: "files" }))).toEqual([
        ".gitattributes",
        ".gitignore",
        "tide.txt",
        "припливи.txt",
      ]);
      expect(linesOf(yield* look({ for: "files", path: "t*.txt" }))).toEqual(["tide.txt"]);
      expect(linesOf(yield* look({ for: "text", text: "^(six|eight)" }))).toEqual([
        "tide.txt:1:six",
        "tide.txt:3:eight",
        "припливи.txt:1:six more",
      ]);
    }),
  );

  it.effect("has what was committed, and what is not yet", () =>
    Effect.gen(function* () {
      const { look } = yield* repository;
      expect(linesOf(yield* look({ for: "history", path: "tide.txt" }))).toEqual([
        expect.stringMatching(/ Mira: (?:one more|the first tide)$/),
        expect.stringMatching(/ Mira: (?:one more|the first tide)$/),
      ]);
      const added = (text: string) => linesOf(text).filter((line) => /^\+\w/.test(line));
      expect(added(yield* look({ for: "change" }))).toEqual(["+eight"]);
      expect(added(yield* look({ for: "change", commit: "main" }))).toEqual(["+seven"]);
      expect(added(yield* look({ for: "change", commit: "main~1..main" }))).toEqual(["+seven"]);
      expect(yield* look({ for: "change", commit: "main~1:tide.txt" })).toBe("six\n");
    }),
  );

  it.effect("runs no program that is set there, and takes nothing for an option", () =>
    Effect.gen(function* () {
      const { look, names } = yield* repository;
      const before = yield* names;
      yield* Effect.forEach(["files", "history", "change"] as const, (what) => look({ for: what }));
      yield* look({ for: "change", commit: "main" });
      for (const said of ["--output=written", "-Otouch", "--ext-diff", "-f.env"]) {
        yield* look({ for: "text", text: said, path: said });
        yield* look({ for: "files", path: said });
        yield* look({ for: "history", commit: said });
        yield* look({ for: "change", commit: said });
        yield* look({ for: "change", commit: `${said}..main` });
      }
      expect(yield* names).toEqual(before);
    }),
  );

  it.effect("needs to know what text to look for", () =>
    Effect.sync(() => {
      expect(Result.isFailure(lookCommand({ for: "text" }))).toBe(true);
    }),
  );
});
