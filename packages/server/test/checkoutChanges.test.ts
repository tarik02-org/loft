// @module-tag database
import type { Changes } from "@loft/plugin-coding/Changes";
import { CheckoutChanges } from "@loft/plugin-coding/server/CheckoutChanges";
import { codingPlugin } from "@loft/plugin-coding/server/plugin";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, layer } from "@effect/vitest";

import { add, machine } from "./support/kits/checkouts.ts";
import { lettingOut } from "./support/lettingOut.ts";
import { environment, say, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";

const app = lettingOut([codingPlugin], CheckoutChanges);
const commit = { since: "commit", counted: "all" } as const;
const branch = { since: "branch", counted: "all" } as const;
const onWindows = (...lines: ReadonlyArray<string>) => lines.join("\r\n");
const kinds = ({ files }: Changes) =>
  files.map(({ path, kind, added, removed }) => `${kind} ${path} +${added ?? "?"} -${removed ?? "?"}`);

const folded = ({ files }: Changes) => files.flatMap(({ path, folds }) => (folds ? [`${path}: ${folds}`] : []));

layer(LoftTest({ plugins: [codingPlugin, app.plugin] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("says what has changed since the last commit, and on the branch", () =>
    Effect.gen(function* () {
      const { env, git, write, repository, fs } = yield* machine;
      const site = yield* repository("site");
      const { projectId } = yield* thread([env]);
      const { id } = yield* add(projectId, env, site);
      const { changes, patch } = yield* app.services;
      const clean = yield* changes(id, commit);
      yield* git(site, "switch", "-qc", "topic");
      yield* write("site/src/a.ts", "one\n2\nthree\nfour\n");
      yield* git(site, "commit", "-qam", "second");
      yield* write("site/src/a.ts", "one\n2\nthree\nfour\nfive\n");
      yield* git(site, "mv", "src/old.ts", "src/new.ts");
      yield* fs.remove(`${site}/gone.ts`);
      yield* write("site/[odd] name.txt", "hi\n");
      yield* fs.writeFile(`${site}/bytes.bin`, new Uint8Array([0, 1, 2]));
      yield* git(site, "add", "bytes.bin");
      const uncommitted = yield* changes(id, commit);
      const seen = {
        clean,
        commit: uncommitted,
        branch: yield* changes(id, branch),
        patches: {
          commit: yield* patch(id, commit, { path: "src/a.ts" }),
          branch: yield* patch(id, branch, { path: "src/a.ts" }),
          untracked: yield* patch(id, commit, { path: "[odd] name.txt" }),
          renamed: yield* patch(id, commit, { path: "src/new.ts", from: "src/old.ts" }),
          outside: yield* Effect.flip(patch(id, commit, { path: "../../etc/passwd" })),
        },
      };
      expect(seen.clean).toEqual({ branch: "main", base: null, ahead: 0, behind: 0, files: [], isCut: false });
      expect(seen.commit.branch).toBe("topic");
      expect(kinds(seen.commit)).toEqual([
        "Untracked [odd] name.txt +1 -0",
        "Added bytes.bin +? -?",
        "Deleted gone.ts +0 -1",
        "Modified src/a.ts +1 -0",
        "Renamed src/new.ts +0 -0",
      ]);
      expect(seen.branch.base).toBe("main");
      expect(kinds(seen.branch)).toContain("Modified src/a.ts +3 -1");
      const { patches } = seen;
      expect(patches.commit.text).toMatch(/\n four\n\+five\n$/);
      expect(patches.branch.text).toContain("-two\n+2\n");
      expect(patches.untracked.text).toContain("+hi\n");
      expect(patches.renamed.text).toContain("rename from src/old.ts");
      expect(patches.outside).toMatchObject({ _tag: "RepositoryProblem" });
    }),
  );

  it.effect("counts the lines of files that git does not track, but of none that is not text or is very large", () =>
    Effect.gen(function* () {
      const { env, git, write, repository, fs } = yield* machine;
      const site = yield* repository("site");
      yield* git(site, "config", "submodule.recurse", "true");
      yield* write("site/src/new.ts", "one\ntwo\nthe last has no end");
      yield* write("site/-dash", "one\n");
      yield* write("site/two\nlines", "one\ntwo\n");
      yield* write("site/large.txt", "line\n".repeat(200_000));
      yield* fs.writeFile(`${site}/bytes.bin`, new Uint8Array([0, 1, 2]));
      const { projectId } = yield* thread([env]);
      const { id } = yield* add(projectId, env, site);
      const { changes, patch } = yield* app.services;
      const counted = yield* changes(id, commit);
      const shown = yield* patch(id, commit, { path: "src/new.ts" });
      expect(kinds(counted)).toEqual([
        "Untracked -dash +1 -0",
        "Untracked bytes.bin +? -?",
        "Untracked large.txt +? -?",
        "Untracked src/new.ts +3 -0",
        "Untracked two\nlines +2 -0",
      ]);
      expect(shown.text).toContain("@@ -0,0 +1,3 @@");
    }),
  );

  it.effect("leaves out changes of spaces alone when they do not count", () =>
    Effect.gen(function* () {
      const { env, write, repository } = yield* machine;
      const site = yield* repository("site");
      yield* write("site/src/a.ts", "  one\ntwo\nTHREE\n");
      yield* write("site/gone.ts", "  x\n");
      const { projectId } = yield* thread([env]);
      const { id } = yield* add(projectId, env, site);
      const { changes, patch } = yield* app.services;
      const counted = { since: "commit", counted: "real" } as const;
      const all = yield* changes(id, commit);
      const real = yield* changes(id, counted);
      const text = (yield* patch(id, counted, { path: "src/a.ts" })).text;
      expect(kinds(all)).toEqual(["Modified gone.ts +1 -1", "Modified src/a.ts +2 -2"]);
      expect(kinds(real)).toEqual(["Modified src/a.ts +1 -1"]);
      expect(text).toContain("+THREE");
      expect(text).not.toContain("+  one");
    }),
  );

  it.effect("tells all lines of a file in its patch, as they are in both", () =>
    Effect.gen(function* () {
      const { env, git, write, repository, fs } = yield* machine;
      const site = yield* repository("site");
      const same = Array.from({ length: 30 }, (_, index) => `line ${index}`);
      const now = onWindows("1", "two", ...same, "last", "more");
      yield* write("site/src/a.ts", onWindows("one", " two", ...same, "last"));
      yield* git(site, "commit", "-qam", "Windows");
      yield* write("site/src/a.ts", now);
      const { projectId } = yield* thread([env]);
      const { id } = yield* add(projectId, env, site);
      const { patch } = yield* app.services;
      const linesOf = (counted: "all" | "real") =>
        Effect.gen(function* () {
          const { text } = yield* patch(id, { since: "commit", counted }, { path: "src/a.ts", isWhole: true });
          const lines = text.slice(text.indexOf("\n@@ ") + 1).split("\n");
          const side = (sign: string) =>
            lines.filter((line) => line.startsWith(" ") || line.startsWith(sign)).map((line) => line.slice(1));
          return { hunks: lines.filter((line) => line.startsWith("@@ ")).length, old: side("-"), now: side("+") };
        });
      const [all, real] = [yield* linesOf("all"), yield* linesOf("real")];
      expect([all.hunks, real.hunks]).toEqual([1, 1]);
      expect(all.now.join("\n").trimEnd()).toBe(now);
      expect(all.old.slice(0, 3)).toEqual(["one\r", " two\r", "line 0\r"]);
      // Which spaces it had is not among these changes, and both sides have those of now.
      expect(real.now).toEqual(all.now);
      expect(real.old.slice(0, 3)).toEqual(["one\r", "two\r", "line 0\r"]);
      yield* write("site/src/a.ts", "x\n".repeat(600_000));
      const long = yield* patch(id, commit, { path: "src/a.ts", isWhole: true });
      expect(long).toEqual({ text: "", isTooLong: true });
      yield* fs.writeFile(`${site}/src/a.ts`, new Uint8Array([0, 1, 2]));
      expect((yield* patch(id, commit, { path: "src/a.ts", isWhole: true })).text).toContain("Binary files");
    }),
  );

  it.effect("works before the first commit, without a branch, and says what is wrong elsewhere", () =>
    Effect.gen(function* () {
      const { env, cwd, git, write, repository, fs } = yield* machine;
      yield* fs.makeDirectory(`${cwd}/fresh`);
      yield* git(`${cwd}/fresh`, "init", "-q", "-b", "main");
      yield* write("fresh/a.txt", "a\n");
      yield* git(`${cwd}/fresh`, "add", ".");
      const { projectId } = yield* thread([env]);
      const { changes } = yield* app.services;
      const fresh = yield* changes((yield* add(projectId, env, `${cwd}/fresh`)).id, branch);
      const site = yield* repository("site");
      yield* git(site, "switch", "-q", "--detach");
      yield* git(site, "branch", "-m", "main", "other");
      const { id } = yield* add(projectId, env, site);
      const result = {
        fresh,
        detached: yield* changes(id, commit),
        noMain: yield* Effect.flip(changes(id, branch)),
      };
      yield* fs.remove(site, { recursive: true });
      const seen = { ...result, gone: yield* Effect.flip(changes(id, commit)) };
      expect(kinds(seen.fresh)).toEqual(["Added a.txt +1 -0"]);
      expect(seen.detached.branch).toBeNull();
      expect([seen.noMain, seen.gone].map(({ _tag }) => _tag)).toEqual(["RepositoryProblem", "RepositoryProblem"]);
    }),
  );

  it.effect("says which files nobody has to read, as Git reads the attributes there", () =>
    Effect.gen(function* () {
      const { env, git, write, repository, fs } = yield* machine;
      const site = yield* repository("site");
      yield* fs.makeDirectory(`${site}/vendor`);
      yield* write("site/.gitattributes", "*.gen.ts linguist-generated\n*.pb.ts gitlab-generated\n*.csv -diff\n");
      yield* write("site/vendor/.gitattributes", "* linguist-vendored\n");
      yield* write("site/two\nlines.gen.ts", "new\n");
      yield* write("site/data.csv", "1\n");
      yield* write("site/tide.pb.ts", "new\n");
      yield* write("site/vendor/a.c", "new\n");
      yield* write("site/yarn.lock", "new\n");
      const { projectId } = yield* thread([env]);
      const { id } = yield* add(projectId, env, site);
      const { changes } = yield* app.services;
      expect(folded(yield* changes(id, commit))).toEqual([
        "data.csv: noDiff",
        "tide.pb.ts: generated",
        "two\nlines.gen.ts: generated",
        "vendor/.gitattributes: vendored",
        "vendor/a.c: vendored",
        "yarn.lock: generated",
      ]);
      // Somebody has to settle it.
      yield* git(site, "add", "-A");
      yield* git(site, "commit", "-qm", "ours");
      yield* git(site, "checkout", "-qb", "theirs", "HEAD~1");
      yield* write("site/yarn.lock", "theirs\n");
      yield* git(site, "add", "-A");
      yield* git(site, "commit", "-qm", "theirs");
      yield* Effect.exit(git(site, "merge", "main"));
      const { files } = yield* changes(id, commit);
      expect(files.find(({ path }) => path === "yarn.lock")).toEqual(
        expect.not.objectContaining({ folds: expect.anything() }),
      );
      expect(files.find(({ path }) => path === "yarn.lock")?.kind).toBe("Conflicted");
    }),
  );

  it.effect("gives what a file was before its changes, byte by byte, as its patch names it", () =>
    Effect.gen(function* () {
      const { env, git, write, repository, fs } = yield* machine;
      const site = yield* repository("site");
      // More than is read at once, and with all that is no text.
      const before = Uint8Array.from({ length: 1024 * 1024 + 700 }, (_, index) => (index * 31) % 256);
      yield* fs.writeFile(`${site}/map.png`, before);
      yield* git(site, "add", "map.png");
      yield* git(site, "commit", "-qm", "map");
      yield* write("site/map.png", "\0other");
      const { projectId } = yield* thread([env]);
      const { id } = yield* add(projectId, env, site);
      const { patch, blob } = yield* app.services;
      const { text } = yield* patch(id, commit, { path: "map.png" });
      const [, was = "", now = ""] = /^index (\w+)\.\.(\w+)/m.exec(text) ?? [];
      const there = yield* blob(id, was);
      const read = (from: number, size: number) => Stream.mkUint8Array(there.read(from, size));
      expect(text).toContain("Binary files");
      expect(now).toMatch(/[1-9a-f]/);
      expect(there.size).toBe(before.length);
      expect(Buffer.compare(yield* read(0, there.size), before)).toBe(0);
      expect(yield* read(1000, 3)).toEqual(before.slice(1000, 1003));
      expect(yield* Effect.flip(blob(id, "0123456789abcdef"))).toMatchObject({ _tag: "RepositoryProblem" });
    }),
  );

  it.effect("gives what Git LFS has fetched in the place of its pointer, also in a worktree", () =>
    Effect.gen(function* () {
      const { env, cwd, git, write, repository, fs } = yield* machine;
      const site = yield* repository("site");
      const oid = "1a".repeat(32);
      yield* write("site/map.png", `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize 5\n`);
      yield* git(site, "add", "map.png");
      yield* git(site, "commit", "-qm", "map");
      yield* git(site, "worktree", "add", "-q", `${cwd}/beside`);
      yield* write("beside/map.png", "\0other");
      const { projectId } = yield* thread([env]);
      const { id } = yield* add(projectId, env, `${cwd}/beside`);
      const { patch, blob } = yield* app.services;
      const { text } = yield* patch(id, commit, { path: "map.png" });
      const [, was = ""] = /^index (\w+)\.\./m.exec(text) ?? [];
      expect(yield* Effect.flip(blob(id, was))).toMatchObject({ detail: "Git LFS has not fetched it to this folder" });

      const folder = `${site}/.git/lfs/objects/1a/1a`;
      yield* fs.makeDirectory(folder, { recursive: true });
      yield* fs.writeFileString(`${folder}/${oid}`, "a map");
      const there = yield* blob(id, was);
      expect(there.size).toBe(5);
      expect(new TextDecoder().decode(yield* Stream.mkUint8Array(there.read(2, 3)))).toBe("map");
    }),
  );

  it.effect("runs no program that the repository names", () =>
    Effect.gen(function* () {
      const { env, cwd, git, write, repository, fs } = yield* machine;
      const site = yield* repository("site");
      const mark = `touch ${cwd}/ran-`;
      for (const [name, value] of [
        ["core.fsmonitor", `${mark}monitor`],
        ["diff.external", `${mark}external`],
        ["diff.x.textconv", `${mark}textconv`],
        ["core.pager", `${mark}pager`],
      ] as const) {
        yield* git(site, "config", name, value);
      }
      yield* write("site/.gitattributes", "*.ts diff=x\n");
      yield* write("site/src/a.ts", "changed\n");
      yield* write("site/src/untracked.ts", "new\n");
      const { projectId } = yield* thread([env]);
      const { id } = yield* add(projectId, env, site);
      const { changes, patch } = yield* app.services;
      yield* changes(id, branch);
      const shown = yield* patch(id, commit, { path: "src/a.ts" });
      const marks = (yield* fs.readDirectory(cwd)).filter((name) => name.startsWith("ran-"));
      const text = shown.text;
      expect(marks).toEqual([]);
      expect(text).toContain("+changed");
    }),
  );

  it.effect("tells an agent what has changed in a project that a message speaks of, within its family", () =>
    Effect.gen(function* () {
      const { env, write, repository } = yield* machine;
      const site = yield* repository("site");
      yield* write("site/new.txt", "hi\n");
      const worker = yield* thread([env]);
      yield* add(worker.projectId, env, site);
      const read = call("read_mention", { link: `[@changes](loft:coding/changes/${worker.projectId})` });
      const beside = yield* thread([], worker.projectId);
      const unrelated = yield* thread([env]);
      expect(resultOf(yield* say(unrelated.id, read))).toMatchObject({ isError: true });
      const stranger = yield* thread([yield* environment((yield* zone).id)]);
      const told = resultOf(yield* say(beside.id, read));
      const refused = resultOf(yield* say(stranger.id, read));
      expect(told?.text).toContain("Untracked new.txt");
      expect(refused).toMatchObject({ isError: true });
      expect(refused?.text).not.toContain("new.txt");
    }),
  );
});
