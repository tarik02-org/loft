// @module-tag database
import { ModelId } from "@loft/domain/Model";
import type { Environment } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import type { ProjectFolder } from "@loft/domain/ProjectFolder";
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { expect, layer } from "@effect/vitest";

import { Contexts } from "../src/context/Contexts.ts";
import { EnvironmentPrograms } from "../src/environments/EnvironmentPrograms.ts";
import { Folders } from "../src/folders/Folders.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { Repositories } from "../src/repositories/Repositories.ts";
import { atOnce } from "./support/atOnce.ts";
import { environment, say, settled, start, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { call, linesIn, resultOf, untilMade } from "./support/plain.ts";
import { ofOwn, projectSays } from "./support/policies.ts";

/** The home folder of this machine for its programs: nothing in a folder for temporary files is work. */
const HOME = await forFile(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.realPath(yield* fs.makeTempDirectory({ prefix: "loft-home-" }));
  }),
);
process.env["HOME"] = HOME;

const machine = Effect.gen(function* () {
  const env = yield* environment((yield* zone).id);
  const fs = yield* FileSystem.FileSystem;
  const { print } = yield* EnvironmentPrograms;
  const root = `${HOME}/${env.name}`;
  yield* fs.makeDirectory(root);
  const git = Effect.fnUntraced(function* (folder: string, ...argv: ReadonlyArray<string>) {
    const identity = ["-c", "user.name=a", "-c", "user.email=a@b.example", "-c", "commit.gpgsign=false"];
    const { exitCode, error } = yield* print(env, ["git", ...identity, ...argv], {
      cwd: folder,
      timeout: Duration.seconds(20),
      maxSize: 10_000,
    });
    return exitCode === 0 ? undefined : yield* Effect.die(new Error(error));
  });
  /** With one commit. */
  const checkout = Effect.fnUntraced(function* (name: string) {
    const path = `${root}/${name}`;
    yield* fs.makeDirectory(`${path}/src`, { recursive: true });
    yield* git(path, "init", "-q", "-b", "main");
    yield* git(path, "commit", "-q", "--allow-empty", "-m", "first");
    return path;
  });
  return { env, root, checkout, git, fs };
});

const add = Effect.fnUntraced(function* (
  id: ProjectId,
  { id: environmentId }: Pick<Environment, "id">,
  path: string,
  by: "person" | "agent" = "person",
) {
  return yield* (yield* Folders).add(id, { environmentId, path }, by);
});
const listed = Effect.fnUntraced(function* (id: ProjectId) {
  return (yield* (yield* Folders).list(id)).map(
    ({ path, isMain, isRepository }: ProjectFolder) => `${path}${isMain ? " main" : ""}${isRepository ? "" : " plain"}`,
  );
});
/** What a call has answered in a thread. */
const use = Effect.fnUntraced(function* (
  { id }: Pick<Thread.Thread, "id">,
  name: string,
  input: Record<string, unknown>,
) {
  return resultOf(yield* say(id, call(name, input)))?.text ?? "";
});
const word = (text: string) => /\[Loft: (?<said>.*)\]/s.exec(text)?.groups?.["said"] ?? "";

/** A line of a script, which goes on once `go` is there. */
const waiting = `echo > began; ${untilMade("go")}; echo kept > made.txt; pwd`;

// What needs an agent, git or the database. The rules are in `folders.test.ts`.
layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("makes the folder that an agent asks for, with those above it that are missing", () =>
    Effect.gen(function* () {
      const { env, root, fs } = yield* machine;
      const here = yield* thread([env]);
      const path = `${root}/harbours/north/tides`;
      yield* use(here, "equip", { what: `env/${env.name}`, folder: path, make: true, why: "To begin there" });
      expect(yield* fs.exists(path)).toBe(true);
      expect(yield* listed(here.projectId)).toEqual([`${path} main plain`]);
    }),
  );

  it.effect(
    "begins a project that an agent starts in the folder that it names, and none in one that is not there",
    () =>
      Effect.gen(function* () {
        const { env, checkout, root } = yield* machine;
        const site = yield* checkout("site");
        const here = yield* thread([env]);
        yield* projectSays(here.projectId, ofOwn("projects", "allow"));
        const begin = (path: string) =>
          use(here, "start_project", { name: "Tides", task: "hello", folders: [{ at: env.name, path }], wait: false });
        const refused = yield* begin(`${root}/nowhere`);
        const before = yield* (yield* Threads).startedBy(here.id);
        yield* begin(site);
        const [started] = yield* (yield* Threads).startedBy(here.id);
        expect(refused).toContain(`There is no folder ${root}/nowhere at ${env.name}.`);
        expect(before).toEqual([]);
        expect(yield* listed((yield* Effect.fromNullishOr(started)).projectId)).toEqual([`${site} main`]);
      }),
  );

  it.effect("begins in one place until the agent is told of another one, whatever a person changes meanwhile", () =>
    Effect.gen(function* () {
      const { env, checkout, fs } = yield* machine;
      const [site, api] = [yield* checkout("site"), yield* checkout("api")];
      const here = yield* thread([env]);
      yield* add(here.projectId, env, site);
      const other = yield* add(here.projectId, env, api);
      yield* say(here.id, "hello");
      const position = (yield* (yield* Threads).itemsAfter(here.id, 0)).at(-1)?.position ?? 0;
      const code = `
        const first = await tools.bash({ command: ${JSON.stringify(waiting)} });
        const second = await tools.bash({ command: "pwd" });
        const third = await tools.read({ path: "made.txt" });
        await tools.write({ path: "written.txt", content: "w" });
        await tools.copy({ from: { at: ${JSON.stringify(env.name)}, path: "made.txt" }, to: { at: "workspace", path: "/workspace/made.txt" } });
        return JSON.stringify([first.output.trim(), second.output.trim(), third.trim()]);`;
      yield* start(here.id, call("codemode", { code }));
      yield* linesIn(`${site}/began`, 1);
      yield* (yield* Folders).setMain(other.id);
      yield* fs.writeFileString(`${site}/go`, "");
      const during = resultOf(yield* settled(here.id, position))?.text ?? "";
      const seen = {
        site,
        api,
        during,
        isWritten: yield* fs.exists(`${site}/written.txt`),
        after: yield* use(here, "bash", { command: "pwd" }),
      };
      expect(seen.during.split("\n")[0]).toBe(JSON.stringify([seen.site, seen.site, "kept"]));
      expect(seen.isWritten).toBe(true);
      expect(seen.after).toBe(seen.api);
    }),
  );

  it.effect("means the same folder with a path for every tool, also while that is not there", () =>
    Effect.gen(function* () {
      const { env, root, fs } = yield* machine;
      yield* (yield* Catalog).updateEnvironment(env.id, { ...env, folder: `~/${env.name}/usual` });
      const here = yield* thread([env]);
      const missing = yield* use(here, "bash", { command: "pwd" });
      yield* use(here, "write", { path: "notes/a.md", content: "a" });
      const seen = {
        root,
        missing,
        isThere: yield* fs.exists(`${root}/usual/notes/a.md`),
        after: yield* use(here, "bash", { command: "pwd; cat notes/a.md" }),
      };
      expect(seen.missing).toContain("does not exist");
      expect(seen.isThere).toBe(true);
      expect(seen.after).toBe(`${seen.root}/usual\na`);
    }),
  );

  it.effect("remembers a checkout that an agent went to from the main folder", () =>
    Effect.gen(function* () {
      const { env, checkout } = yield* machine;
      const [site, api] = [yield* checkout("site"), yield* checkout("api")];
      const here = yield* thread([env]);
      yield* add(here.projectId, env, site);
      yield* use(here, "bash", { command: "cd ../api && ls" });
      const { checkouts } = yield* Repositories;
      const found = yield* checkouts(here.projectId).pipe(
        waitUntil("the checkout beside the main folder", (all) => all.some(({ path }) => path === api)),
      );
      const seen = { site, api, paths: found.map(({ path }) => path).toSorted() };
      expect(seen.paths).toEqual([seen.api, seen.site]);
    }),
  );

  it.effect("goes by what a person does with folders while an agent changes them too", () =>
    Effect.gen(function* () {
      const { env, checkout } = yield* machine;
      const [site, api] = [yield* checkout("site"), yield* checkout("api")];
      const folders = yield* Folders;

      const { projectId } = yield* thread([env]);
      yield* add(projectId, env, site);
      const taken = yield* add(projectId, env, api, "agent");
      const takeAway = folders.remove(taken.id, "person");
      const [, addedAgain] = yield* atOnce(takeAway, Effect.flip(add(projectId, env, api, "agent")), "projects");
      const withoutIt = yield* listed(projectId);

      const worktree = yield* checkout("worktree");
      const { id } = yield* add(projectId, env, worktree, "agent");
      yield* atOnce(folders.remove(id, "person"), folders.remove(id, "agent"), "projects");
      const stillKnown = yield* Effect.flip(add(projectId, env, worktree, "agent"));
      const seen = { site, addedAgain, withoutIt, stillKnown };
      expect(seen.addedAgain.message).toContain("The person took");
      expect(seen.withoutIt).toEqual([`${seen.site} main`]);
      expect(seen.stillKnown.message).toContain("The person took");
    }),
  );

  it.effect("asks about a worktree that was made, and reminds of one that is gone", () =>
    Effect.gen(function* () {
      const { env, root, checkout } = yield* machine;
      const site = yield* checkout("site");
      const here = yield* thread([env]);
      yield* add(here.projectId, env, site);
      const made = yield* use(here, "bash", { command: `git worktree add -q -b topic ../topic` });
      yield* use(here, "folder", { do: "add", path: `${root}/topic` });
      const list = yield* listed(here.projectId);
      const removed = yield* use(here, "bash", { command: `git worktree remove ${root}/topic` });
      const away = yield* use(here, "folder", { do: "remove", path: `${root}/topic` });
      const seen = { site, topic: `${root}/topic`, made, list, removed, away, left: yield* listed(here.projectId) };
      expect(word(seen.made)).toContain(`\`${seen.topic}\` is not one of the folders`);
      expect(seen.list).toEqual([`${seen.site} main`, seen.topic]);
      expect(word(seen.removed)).toContain(`\`${seen.topic}\` is still one of the folders`);
      expect(seen.away).toContain("no folder of this project any more");
      expect(seen.left).toEqual([`${seen.site} main`]);
    }),
  );

  it.effect("takes a folder where the agent says, of two environments of which none is the main one", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const [one, other] = [yield* environment(zoneId), yield* environment(zoneId)];
      const here = yield* thread([one, other]);
      const at = other.name;
      const root = `${HOME}/${at}`;
      const [first, second] = [`${root}/first`, `${root}/second`];
      const fs = yield* FileSystem.FileSystem;
      yield* Effect.forEach([first, second], (path) => fs.makeDirectory(path, { recursive: true }));
      const without = yield* use(here, "folder", { do: "add", path: first });
      const kept = yield* use(here, "folder", { at: "workspace", do: "add", path: first });
      const added = yield* use(here, "folder", { at, do: "add", path: first });
      const main = yield* use(here, "folder", { at, do: "main", path: second });
      const both = yield* (yield* Folders).list(here.projectId);
      const removed = yield* use(here, "folder", { at, do: "remove", path: first });
      const places = [one.name, at].toSorted((a, b) => a.localeCompare(b)).join(", ");
      expect(without).toBe(`Say where with \`at\`. There are: ${places}`);
      expect(kept).toContain(`"workspace" is not attached. There are: ${places}.`);
      expect(added).toContain(`\`${first}\` at ${at} is a folder of this project`);
      expect(main).toContain(`\`${second}\` at ${at} is a folder of this project, and the main one there`);
      expect(both.map(({ environmentId }) => environmentId)).toEqual([other.id, other.id]);
      expect(removed).toContain("no folder of this project any more");
      expect(yield* listed(here.projectId)).toEqual([`${second} main plain`]);
    }),
  );

  it.effect("tells the agent of them with its next message, once for each change, and a child of those above", () =>
    Effect.gen(function* () {
      const { env, checkout, fs } = yield* machine;
      const site = yield* checkout("site");
      const here = yield* thread([env]);
      const contexts = yield* Contexts;
      const toldTo = (id: Thread.ThreadId) =>
        contexts.text({ threadId: id, place: "message", id: "loft/folders" }).pipe(Effect.orElseSucceed(() => ""));
      const before = yield* toldTo(here.id);
      yield* add(here.projectId, env, site);
      const toldAt = Effect.map(
        contexts.thread(here.id),
        ({ parts }) => parts.find(({ id }) => id === "loft/folders")?.toldAt,
      );
      yield* say(here.id, "and now");
      const after = yield* toldTo(here.id);
      const first = yield* toldAt;
      yield* say(here.id, "again");
      const second = yield* toldAt;
      const child = yield* (yield* Threads).start({
        place: { parentId: here.projectId, environmentIds: [env.id] },
        model: ModelId.make("demo/echo"),
        effort: null,
        message: { text: "hello", attachmentIds: [] },
      });
      const below = yield* (yield* Folders).told(child.projectId);
      yield* fs.remove(site, { recursive: true });
      const gone = yield* use(here, "bash", { command: "pwd" });
      const elsewhere = yield* use(here, "bash", { command: "pwd", cwd: "~" });
      yield* (yield* Projects).equip(here.projectId, { detach: [env.id] });
      const seen = {
        env,
        site,
        before,
        after,
        isToldOnce: first !== undefined && first === second,
        below,
        gone,
        elsewhere,
        none: yield* (yield* Folders).told(here.projectId),
      };
      expect(seen.before).toContain(`${seen.env.name}: none yet. Commands begin in the home folder`);
      expect(seen.after).toContain(`${seen.env.name}: \`${seen.site}\` (main)`);
      expect(seen.isToldOnce).toBe(true);
      expect(seen.below).toContain(`${seen.env.name}: none yet`);
      expect(seen.below).toContain(`the work is in \`${seen.site}\` at ${seen.env.name}`);
      expect(seen.gone).toContain("does not exist any more");
      expect(seen.elsewhere).toBe(HOME);
      expect(seen.none).toBeUndefined();
    }),
  );
});
