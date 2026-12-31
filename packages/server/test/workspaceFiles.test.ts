import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { ProjectId } from "@loft/domain/Project";
import { waitUntil } from "@loft/domain/testing/waiting";
import { MAX_FILE_SIZE, MAX_FILES, MAX_READ_SIZE, MAX_TOTAL_SIZE } from "@loft/domain/WorkspaceFile";
import type { FileProblem } from "@loft/domain/WorkspaceFile";
import { expect, layer } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { makeWorkspaceRows, workspaceFileStoreTest } from "../src/files/WorkspaceFileStoreTest.ts";
import { Shell } from "../src/shell/Shell.ts";
import { attachmentCalled, makeBeside, workspaceOver } from "./support/kits/workspaceHere.ts";
import { utf8 } from "./support/plain.ts";

// What agents do with them is in `agentsWorkspace.test.ts`, and what several servers do at once in the one with `Live`.

const rows = makeWorkspaceRows();
const beside = makeBeside();
const Here = workspaceOver(beside).pipe(Layer.provideMerge(Layer.merge(workspaceFileStoreTest(rows), WithoutDatabase)));

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const code = <A, R>(effect: Effect.Effect<A, FileProblem, R>) =>
  Effect.map(Effect.flip(effect), (problem) => problem.code);
/** A project of its own, whose files are asked for by their paths. */
const projectHere = Effect.gen(function* () {
  const files = yield* WorkspaceFiles;
  const id = ProjectId.make(crypto.randomUUID());
  return {
    id,
    write: (path: string, content = path, options = {}) => files.write(id, path, utf8(content), options),
    read: (path: string) => Effect.map(files.read(id, path), text),
    folder: (path: string, parents = false) => files.makeFolder(id, path, { parents }),
    remove: (path: string, how = {}) => files.remove(id, path, { recursive: false, force: false, ...how }),
    move: (from: string, to: string) => files.move(id, from, to),
    link: (target: string, path: string) => files.link(id, target, path),
    stat: (path: string, follow = true) => files.stat(id, path, { follow }),
    list: (path: string) => Effect.map(files.list(id, path), (all) => all.map((one) => one.path)),
  };
});
/** What a script prints in a project. */
const script = Effect.fnUntraced(function* (projectId: ProjectId, command: string, seconds = 20) {
  return yield* (yield* Shell).run({ projectId, command, timeout: Duration.seconds(seconds), env: {} });
});

layer(Here)("the files of a project", (it) => {
  it.effect("are written, added to and read, each in its own project", () =>
    Effect.gen(function* () {
      const [here, there] = [yield* projectHere, yield* projectHere];
      yield* here.write("/workspace/a", "one ");
      yield* here.write("/workspace/a", "two", { how: "append" });
      yield* there.write("/workspace/a", "other");
      expect([yield* here.read("/workspace/a"), yield* there.read("/workspace/a")]).toEqual(["one two", "other"]);
      expect(yield* code(here.write("/workspace/a", "", { how: "create" }))).toBe("EEXIST");
      yield* here.write("/workspace/run", "", { how: "create", mode: 0o755 });
      yield* here.write("/workspace/run", "again");
      expect(yield* here.stat("/workspace/run")).toMatchObject({ kind: "file", size: 5, mode: 0o755 });
      expect(yield* code(here.read("/workspace/none"))).toBe("ENOENT");
      expect(yield* code(here.read("/workspace"))).toBe("EISDIR");
      expect(yield* code(here.write("/workspace/none/a"))).toBe("ENOENT");
      expect(yield* code(here.write("/workspace/a/b"))).toBe("ENOTDIR");
      expect(yield* code(here.write("/workspace"))).toBe("EISDIR");
    }),
  );

  it.effect("are in folders, which are made with those above and are only removed with what is in them if asked", () =>
    Effect.gen(function* () {
      const { write, folder, remove, list, stat } = yield* projectHere;
      expect(yield* list("/")).toEqual(["/workspace", "/tmp", "/attachments", "/skills"]);
      expect(yield* code(folder("/workspace/a/b"))).toBe("ENOENT");
      yield* folder("/workspace/a/b", true);
      yield* folder("/workspace/a/b", true);
      expect(yield* code(folder("/workspace/a/b"))).toBe("EEXIST");
      yield* write("/workspace/a/b/file");
      expect(yield* code(folder("/workspace/a/b/file", true))).toBe("EEXIST");
      expect(yield* code(folder("/workspace/a/b/file/c", true))).toBe("ENOTDIR");
      expect(yield* list("/workspace/a")).toEqual(["/workspace/a/b"]);
      expect(yield* code(remove("/workspace/a"))).toBe("ENOTEMPTY");
      expect(yield* code(remove("/workspace/none"))).toBe("ENOENT");
      yield* remove("/workspace/none", { force: true });
      yield* remove("/workspace/none/of/these", { force: true });
      yield* remove("/workspace/a", { recursive: true });
      expect(yield* list("/workspace")).toEqual([]);
      // Those that are always there are only emptied.
      yield* write("/workspace/c");
      yield* remove("/", { recursive: true });
      expect([yield* list("/workspace"), (yield* stat("/workspace")).kind]).toEqual([[], "directory"]);
    }),
  );

  it.effect("are moved with all below them, and never over something that is of another kind or not empty", () =>
    Effect.gen(function* () {
      const { write, folder, move, list, read } = yield* projectHere;
      yield* folder("/workspace/a/deep", true);
      yield* write("/workspace/a/deep/file", "kept");
      yield* write("/workspace/ab", "alike");
      yield* folder("/workspace/empty");
      yield* move("/workspace/a", "/workspace/empty");
      expect(yield* read("/workspace/empty/deep/file")).toBe("kept");
      expect(yield* list("/workspace")).toEqual(["/workspace/ab", "/workspace/empty"]);
      yield* folder("/workspace/other");
      expect(yield* code(move("/workspace/other", "/workspace/empty"))).toBe("ENOTEMPTY");
      expect(yield* code(move("/workspace/other", "/workspace/ab"))).toBe("ENOTDIR");
      expect(yield* code(move("/workspace/ab", "/workspace/other"))).toBe("EISDIR");
      expect(yield* code(move("/workspace/empty", "/workspace/empty/deep/x"))).toBe("EINVAL");
      expect(yield* code(move("/workspace", "/tmp/x"))).toBe("EINVAL");
      expect(yield* code(move("/workspace/none", "/workspace/x"))).toBe("ENOENT");
      yield* move("/workspace/ab", "/workspace/ab");
      yield* write("/workspace/cd", "goes");
      yield* move("/workspace/ab", "/workspace/cd");
      expect(yield* read("/workspace/cd")).toBe("alike");
      expect(yield* list("/workspace")).not.toContain("/workspace/ab");
    }),
  );

  it.effect("are reached through links, but for those that lead round in a circle", () =>
    Effect.gen(function* () {
      const { write, folder, link, read, stat, remove, move } = yield* projectHere;
      yield* folder("/workspace/real/deep", true);
      yield* link("real/deep", "/workspace/dir");
      yield* link("../real/file", "/workspace/real/up");
      yield* write("/workspace/dir/a", "through a folder");
      yield* write("/workspace/real/up", "through a file");
      expect(yield* read("/workspace/real/deep/a")).toBe("through a folder");
      expect(yield* read("/workspace/real/file")).toBe("through a file");
      expect(yield* stat("/workspace/dir")).toMatchObject({ path: "/workspace/real/deep", kind: "directory" });
      expect(yield* stat("/workspace/dir", false)).toMatchObject({ kind: "symlink", target: "real/deep" });
      expect(yield* code(link("x", "/workspace/dir"))).toBe("EEXIST");
      yield* link("b", "/workspace/a");
      yield* link("a", "/workspace/b");
      expect(yield* code(read("/workspace/a"))).toBe("ELOOP");
      // The link goes, and not what it leads to.
      yield* move("/workspace/dir", "/workspace/moved");
      yield* remove("/workspace/moved");
      expect(yield* read("/workspace/real/deep/a")).toBe("through a folder");
    }),
  );

  it.effect("have the attachments and skills among them, which nobody can change there", () =>
    Effect.gen(function* () {
      const { id, write, read, list, remove, move, folder, stat } = yield* projectHere;
      beside.attachments.set(id, [
        attachmentCalled("shot.txt", "last"),
        attachmentCalled("shot.txt", "gone", false),
        attachmentCalled("shot.txt", "first"),
      ]);
      const skill = { isExecutable: true, modifiedAt: 5, size: 4 };
      beside.skills.set(id, [
        { ...skill, path: "/skills/sail/SKILL.md", isExecutable: false, read: Effect.succeed(utf8("Sail")) },
        { ...skill, path: "/skills/sail/bin/go", read: Effect.succeed(utf8("go")) },
      ]);
      // One that is gone keeps its path from the others.
      expect(yield* list("/attachments")).toEqual(["/attachments/shot.txt", "/attachments/shot-3.txt"]);
      expect([yield* read("/attachments/shot.txt"), yield* read("/attachments/shot-3.txt")]).toEqual(["first", "last"]);
      expect(yield* code(read("/attachments/shot-2.txt"))).toBe("ENOENT");
      expect(yield* list("/skills/sail")).toEqual(["/skills/sail/SKILL.md", "/skills/sail/bin"]);
      expect(yield* read("/skills/sail/SKILL.md")).toBe("Sail");
      expect((yield* stat("/skills/sail/bin/go")).mode).toBe(0o555);
      yield* write("/workspace/mine");
      const refused = [
        write("/attachments/shot.txt", "mine"),
        write("/attachments/new"),
        remove("/attachments/shot.txt"),
        move("/attachments/shot.txt", "/workspace/taken"),
        move("/workspace/mine", "/skills/sail/mine"),
        folder("/skills/own"),
      ];
      expect(yield* Effect.forEach(refused, code)).toEqual(refused.map(() => "EROFS"));
    }),
  );

  it.effect("are not taken beyond what a project may have, nor by a path that is too long", () =>
    Effect.gen(function* () {
      const { id, write } = yield* projectHere;
      const files = yield* WorkspaceFiles;
      expect(yield* code(files.write(id, "/workspace/l", new Uint8Array(MAX_FILE_SIZE + 1)))).toBe("EFBIG");
      yield* write("/workspace/most", "x");
      // As if it were as long.
      const most = [...rows.files.values()].find((row) => row.projectId === id && row.path === "/workspace/most");
      expect(most).toBeDefined();
      if (most !== undefined) {
        rows.files.set(most.id, { ...most, size: MAX_TOTAL_SIZE - 10 });
      }
      yield* write("/workspace/fits", "0123456789");
      expect(yield* code(write("/workspace/more", "a"))).toBe("ENOSPC");
      // One of the same size may take its place.
      yield* write("/workspace/fits", "9876543210");
      expect(yield* code(write(`/workspace/${"ü".repeat(600)}`, ""))).toBe("ENAMETOOLONG");

      // The shell has what it reads in memory.
      beside.attachments.set(id, [attachmentCalled("large", "x".repeat(MAX_READ_SIZE + 1))]);
      expect(yield* code(files.read(id, "/attachments/large"))).toBe("EFBIG");
      expect((yield* files.open(id, "/attachments/large")).size).toBe(MAX_READ_SIZE + 1);

      const { id: other, write: writeOther } = yield* projectHere;
      for (let at = 0; at < MAX_FILES; at += 1) {
        const row = { path: `/workspace/${at}`, kind: "file" as const, size: 0, mode: 0, target: null, modifiedAt: 0 };
        rows.files.set(`${other} ${at}`, { ...row, id: `${other} ${at}`, projectId: other, content: utf8("") });
      }
      expect(yield* code(writeOther("/workspace/more", ""))).toBe("ENOSPC");
    }),
  );

  it.effect(
    "are stored encrypted, with a key for each project that is sealed itself, and open only where they are",
    () =>
      Effect.gen(function* () {
        const [one, two] = [yield* projectHere, yield* projectHere];
        yield* one.write("/workspace/a", "PLAIN-SECRET");
        yield* one.write("/workspace/b", "PLAIN-OTHER");
        yield* two.write("/workspace/a", "PLAIN-SECRET");
        const own = [...rows.files.values()].filter(({ projectId }) => projectId === one.id || projectId === two.id);
        expect(own.map(({ content }) => Buffer.from(content ?? []).includes("PLAIN"))).toEqual([false, false, false]);
        const keys = [one.id, two.id].map((id) => Buffer.from(rows.keys.get(id) ?? []).toString("hex"));
        expect([keys[0] === keys[1], keys.every((key) => key.length > 64)]).toEqual([false, true]);
        // Somebody with the database alone puts the content of one file in place of another's.
        const [a, b] = ["/workspace/a", "/workspace/b"].map((path) =>
          own.find((row) => row.projectId === one.id && row.path === path),
        );
        if (a !== undefined && b !== undefined) {
          rows.files.set(b.id, { ...b, content: a.content });
        }
        expect(Exit.isFailure(yield* Effect.exit(one.read("/workspace/b")))).toBe(true);
        expect(yield* one.read("/workspace/a")).toBe("PLAIN-SECRET");
      }),
  );
});

// Bash itself says what these print.
const SCRIPTS = [
  "mkdir -p a/b c && echo x > a/b/f && mv a c/a && find . | sort",
  "echo 1 > f; echo 2 >> f; cp f g; rm f; cat g; ls",
  "mkdir d; echo x > d/f; rmdir d 2>/dev/null || echo full; rm -r d; ls | wc -l | tr -d ' '",
  "echo x > f; ln -s f l; cat l; echo y > l; cat f; readlink l; rm l; ls",
  "mkdir -p r/s; echo in > r/s/f; ln -s r/s d; cat d/f; echo more > d/g; ls r/s; rm d; ls r/s",
  "ln -s nowhere l; cat l 2>/dev/null || echo broken; [ -L l ] && echo link; [ -e l ] || echo absent",
  "ln -s b a; ln -s a b; cat a 2>/dev/null || echo loop",
  "echo x > f; cat f/g 2>/dev/null || echo no; mkdir f 2>/dev/null || echo taken; mkdir -p f/g 2>/dev/null || echo not",
  "echo x > f; chmod 600 f; [ -x f ] || echo plain; chmod +x f; [ -x f ] && echo runs",
  "mkdir a b; echo 1 > a/f; echo 2 > b/f; mv a/f b/f; cat b/f; ls a",
  "mkdir a b; mv a b; ls b; mv b b/c 2>/dev/null || echo itself",
  "echo AP8KgA== | base64 -d > f; wc -c < f | tr -d ' '; cp f g; cat g | base64; cat f g | wc -c | tr -d ' '",
  "touch 'a b' \"c'd\" .hidden; for f in *; do echo \"<$f>\"; done; ls -A | wc -l | tr -d ' '",
  "mkdir -p x/y; cd x/y; echo $(basename $(pwd)); cd ..; echo z > ../top; cat ../top",
  "echo {1..3}.txt | xargs touch; ls *.txt; rm *.txt; ls *.txt 2>/dev/null || echo none",
  "mkdir -p s/t; echo 1 > s/t/f; cp -r s copy; echo 2 > s/t/f; cat copy/t/f; diff s/t/f copy/t/f > /dev/null || echo differ",
  "echo old > f; cat f > g; echo new > f; cat g f; : > f; [ -s f ] || echo empty",
];

layer(Here, { excludeTestServices: true, timeout: "1 minute" })("a script on the files of a project", (it) => {
  it.effect("finds them as bash finds files on a disk", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const disk = yield* fs.makeTempDirectoryScoped({ prefix: "loft-scripts-" });
      const answers = yield* Effect.forEach(
        SCRIPTS,
        Effect.fnUntraced(function* (command, index) {
          const cwd = `${disk}/${index}`;
          yield* fs.makeDirectory(cwd);
          const { id } = yield* projectHere;
          const bash = ChildProcess.make("bash", ["--norc", "-c", `(${command}\n) 2>&1`], { cwd, extendEnv: true });
          return yield* Effect.all({
            here: Effect.map(script(id, command), ({ output }) => output),
            there: spawner.string(bash),
          });
        }),
        { concurrency: 6 },
      );
      expect(SCRIPTS.map((command, index) => [command, answers[index]?.here])).toEqual(
        SCRIPTS.map((command, index) => [command, answers[index]?.there]),
      );
    }),
  );

  it.effect("is ended if it does not end, while other scripts go on", () =>
    Effect.gen(function* () {
      const { id, read } = yield* projectHere;
      const endless = `python3 -c "while True: pass"`;
      const stuck = yield* Effect.forkChild(script(id, `echo > /workspace/one; ${endless}`, 600));
      const hungry = yield* Effect.forkChild(script(id, "echo > /workspace/two; while :; do :; done", 600));
      yield* Effect.forEach(["one", "two"], (name) =>
        Effect.option(read(`/workspace/${name}`)).pipe(
          waitUntil(`script ${name} to run`, (found) => found._tag === "Some"),
        ),
      );
      expect((yield* script(id, "echo here")).output).toBe("here\n");
      expect(stuck.pollUnsafe()).toBeUndefined();
      yield* Fiber.interruptAll([stuck, hungry]);
      expect(yield* Effect.flip(script(id, endless, 1))).toMatchObject({
        _tag: "ShellFailed",
        message: "Killed after 1 seconds",
      });
    }),
  );

  it.effect("finds files with Python as anywhere else", () =>
    Effect.gen(function* () {
      const { id, folder, write } = yield* projectHere;
      yield* folder("/workspace/crates/tide", true);
      yield* write("/workspace/crates/a.rs");
      yield* write("/workspace/crates/tide/B.RS");
      const python = [
        "from pathlib import Path",
        "at = Path('/workspace/crates')",
        "said = lambda all: print(*sorted(map(str, all)))",
        "said(at.rglob('*.rs'))",
        "said(Path('crates').rglob('*'))",
        "said(at.glob('**/*.rs', case_sensitive=False))",
        "print(at.exists(follow_symlinks=False), at.is_dir(follow_symlinks=False), at.is_file(follow_symlinks=False))",
      ].join("\n");
      const { output } = yield* script(id, `cd /workspace; python3 -c "${python}"`);
      expect(output.trim().split("\n")).toEqual([
        "/workspace/crates/a.rs",
        "crates/a.rs crates/tide crates/tide/B.RS",
        "/workspace/crates/a.rs /workspace/crates/tide/B.RS",
        "True True False",
      ]);
    }),
  );

  it.effect("reaches nothing of the server", () =>
    Effect.gen(function* () {
      process.env["LOFT_TEST_SECRET"] = "leaked";
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          delete process.env["LOFT_TEST_SECRET"];
        }),
      );
      const { id } = yield* projectHere;
      const python = `import os; print(dict(os.environ)); print(os.path.exists('/Users'), os.path.exists('/home'))`;
      const { output } = yield* script(
        id,
        `env; cat /etc/passwd; ls /; curl https://example.com; node -v; python3 -c "${python}"; cat ${process.cwd()}/package.json`,
      );
      expect(output).not.toContain("leaked");
      expect(output).not.toContain("root:");
      expect(output).not.toContain('"scripts"');
      expect(output).toContain("curl: command not found");
      expect(output).toContain("False False");
    }),
  );
});
