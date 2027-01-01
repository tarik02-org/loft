import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import { EnvironmentId } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import type { PrintOptions } from "../environments/EnvironmentPrograms.ts";
import { changes, snapshot } from "./turnTrees.ts";

const LOCAL: Environment = {
  id: EnvironmentId.make("local"),
  name: "local",
  target: { _tag: "Local" },
  zones: NO_ZONE,
};

const Local = Layer.unwrap(
  Effect.map(ChildProcessSpawner.ChildProcessSpawner, (spawner) =>
    Layer.mock(EnvironmentPrograms, {
      print: Effect.fnUntraced(
        function* (
          _environment: Environment,
          [program = "", ...args]: ReadonlyArray<string>,
          { cwd, env, maxSize }: PrintOptions,
        ) {
          const process = yield* spawner.spawn(ChildProcess.make(program, args, { cwd, env, extendEnv: true }));
          const [text, error, exitCode] = yield* Effect.all(
            [
              Stream.mkString(Stream.decodeText(process.stdout)),
              Stream.mkString(Stream.decodeText(process.stderr)),
              process.exitCode,
            ],
            { concurrency: "unbounded" },
          );
          return { text: text.slice(0, maxSize), error, exitCode, isCut: text.length > maxSize };
        },
        Effect.scoped,
        Effect.orDie,
      ),
    }),
  ),
).pipe(Layer.provideMerge(NodeServices.layer));

const checkout = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const cwd = yield* fs.makeTempDirectoryScoped();
  const programs = yield* EnvironmentPrograms;
  const shell = Effect.fnUntraced(function* (script: string) {
    const ran = yield* programs.print(LOCAL, ["sh", "-ec", script], {
      cwd,
      timeout: Duration.seconds(5),
      maxSize: 10_000,
    });
    expect(ran).toMatchObject({ exitCode: 0 });
    return ran.text;
  });
  yield* shell(`git init -q --template=
git config user.name test
git config user.email test@example.org
git config commit.gpgSign false`);
  return { cwd, programs, fs, shell };
});

layer(Local)("turn trees", (it) => {
  it.effect("compares what was on disk, including untracked files, even across a commit", () =>
    Effect.gen(function* () {
      const { cwd, programs, fs, shell } = yield* checkout;
      yield* shell(`echo tracked > note
echo deleted > old
git add . && git commit -qm base
echo staged > note && git add note
echo before > note
echo already > 'not staged'`);
      const status = "git --no-optional-locks status --porcelain; git log --oneline; git show-ref";
      const before = yield* shell(status);
      const index = yield* fs.readFile(`${cwd}/.git/index`);
      const start = yield* snapshot(programs, LOCAL, cwd);
      expect(start).toBeTruthy();
      expect(yield* shell(status)).toBe(before);
      expect(yield* fs.readFile(`${cwd}/.git/index`)).toEqual(index);
      expect(yield* fs.readFileString(`${cwd}/note`)).toBe("before\n");

      yield* shell(`echo after > note
rm old
git add -A && git commit -qm done
echo new > 'new file'`);
      const after = yield* shell(status);
      const files = yield* changes(programs, LOCAL, cwd, start ?? "");
      expect(yield* shell(status)).toBe(after);
      expect(files).toMatchObject([
        { path: "new file", added: 1, removed: 0, text: expect.stringContaining("+new\n") },
        { path: "note", added: 1, removed: 1, text: expect.stringContaining("-before\n+after\n") },
        { path: "old", added: 0, removed: 1, text: expect.stringContaining("-deleted\n") },
      ]);
    }),
  );

  it.effect("limits both trees to the project, even in an empty checkout with no index", () =>
    Effect.gen(function* () {
      const { cwd, programs, fs, shell } = yield* checkout;
      const path = `${cwd}/[sub]`;
      yield* fs.makeDirectory(path);
      const start = yield* snapshot(programs, LOCAL, path);
      yield* shell("echo outside > other");
      expect(yield* snapshot(programs, LOCAL, path)).toBe(start);
      yield* fs.writeFileString(`${path}/a\tb`, "inside\n");
      const files = yield* changes(programs, LOCAL, path, start ?? "");
      expect(files).toMatchObject([{ path: "a\tb", text: expect.stringContaining("+inside\n") }]);
      expect(yield* fs.exists(`${cwd}/.git/index`)).toBe(false);
    }),
  );

  it.effect("honors ignores and tracked exceptions without invoking hooks, filters or diff helpers", () =>
    Effect.gen(function* () {
      const { cwd, programs, fs, shell } = yield* checkout;
      yield* shell(`echo '*.txt' > .gitignore
echo '*.txt filter=custom diff=custom' > .gitattributes
echo first > tracked.txt
git add -f tracked.txt
mkdir hooks
printf '#!/bin/sh\ntouch ran\n' > hooks/post-index-change
chmod +x hooks/post-index-change
git config core.hooksPath hooks
git config filter.custom.required true
git config filter.custom.clean 'touch ran; cat'
git config diff.custom.textconv 'touch ran; cat'
git config diff.external 'touch ran'`);
      const start = yield* snapshot(programs, LOCAL, cwd);
      yield* shell("echo second > tracked.txt; echo ignored > untracked.txt");
      const files = yield* changes(programs, LOCAL, cwd, start ?? "");
      expect(files).toMatchObject([{ path: "tracked.txt", text: expect.stringContaining("-first\n+second\n") }]);
      expect(yield* fs.exists(`${cwd}/ran`)).toBe(false);
    }),
  );

  it.effect("keeps patches with their files across a change of type and header-like content", () =>
    Effect.gen(function* () {
      const { cwd, programs, fs, shell } = yield* checkout;
      yield* fs.writeFileString(`${cwd}/a`, "before\n");
      const start = yield* snapshot(programs, LOCAL, cwd);
      yield* shell("rm a; ln -s target a");
      yield* fs.writeFileString(`${cwd}/b`, "one\rdiff --git not a header\n");
      yield* fs.writeFileString(`${cwd}/c`, "last\n");
      const files = yield* changes(programs, LOCAL, cwd, start ?? "");
      expect(files).toMatchObject([
        { path: "a", text: expect.stringContaining("+target") },
        { path: "b", text: expect.stringContaining("+one\rdiff --git not a header\n") },
        { path: "c", text: expect.stringContaining("+last\n") },
      ]);
    }),
  );

  it.effect("keeps binary markers and counts without returning partial patches", () =>
    Effect.gen(function* () {
      const { cwd, programs, fs } = yield* checkout;
      const start = yield* snapshot(programs, LOCAL, cwd);
      yield* fs.writeFileString(`${cwd}/binary`, "\0secret");
      yield* fs.writeFileString(`${cwd}/lock`, "generated line\n".repeat(100_000));
      const files = yield* changes(programs, LOCAL, cwd, start ?? "");
      expect(files).toMatchObject([
        { path: "binary", text: expect.stringContaining("Binary files"), added: 0, removed: 0 },
        { path: "lock", text: "", isTooLong: true, added: 100_000, removed: 0 },
      ]);
    }),
  );

  it.effect("distinguishes no changes from a missing checkout or tree", () =>
    Effect.gen(function* () {
      const { cwd, programs, fs } = yield* checkout;
      const start = yield* snapshot(programs, LOCAL, cwd);
      expect(yield* changes(programs, LOCAL, cwd, start ?? "")).toEqual([]);
      expect(yield* changes(programs, LOCAL, cwd, "a".repeat(40))).toBeUndefined();
      yield* fs.remove(`${cwd}/.git`, { recursive: true });
      expect(yield* snapshot(programs, LOCAL, cwd)).toBeUndefined();
    }),
  );
});
