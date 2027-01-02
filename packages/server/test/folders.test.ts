import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { HOME, makeFoldersHere } from "./support/kits/foldersHere.ts";

// What an agent does with them in a real environment is in `agentsInFolders.test.ts`.

const write = (path: string) => ({ path, content: "a" });

it.effect("says nothing of a look, and says once that work is outside of the folders", () =>
  Effect.gen(function* () {
    const here = yield* makeFoldersHere();
    const { environment, root, checkout, folder } = yield* here.machine();
    const [site, api] = [checkout("site"), checkout("api")];
    folder("plain/notes/more");
    folder("plain/drafts");
    const projectId = yield* here.project([environment]);
    yield* here.folders.add(projectId, { environmentId: environment.id, path: site }, "person");
    const { hears } = yield* here.agent(projectId);
    const silent = [
      ["bash", { command: `cd ${api} && ls && git log -1` }],
      ["bash", { command: "git status", cwd: api }],
      ["read", { path: `${api}/src` }],
      ["write", write(`${site}/src/a.ts`)],
      ["write", write("/tmp/a.txt")],
      ["write", write(`${HOME}/.cache/a.txt`)],
    ] as const;
    for (const [name, input] of silent) {
      expect(yield* hears(name, input)).toBe("");
    }
    expect(yield* hears("write", write(`${api}/src/a.ts`))).toContain(
      `[Loft: \`${api}\` is outside of the folders of this project`,
    );
    expect(yield* hears("bash", { command: "touch b", cwd: `${api}/src` })).toBe("");
    expect(yield* hears("write", write(`${root}/plain/notes/a.md`))).toContain(`\`${root}/plain/notes\` is outside`);
    // Single files are often written into several folders of one place.
    expect(yield* hears("write", write(`${root}/plain/notes/more/a.md`))).toBe("");
    expect(yield* hears("write", write(`${root}/plain/drafts/a.md`))).toBe("");
    // Another conversation is told for itself.
    expect(yield* (yield* here.agent(projectId)).hears("write", write(`${api}/a.ts`))).toContain(api);
    // Nothing becomes a folder by that.
    expect(yield* here.listed(projectId)).toEqual([`${site} main`]);
  }),
);

it.effect("tells the agent once how a project comes to its first folder, and begins there from then on", () =>
  Effect.gen(function* () {
    const here = yield* makeFoldersHere();
    const { environment, checkout } = yield* here.machine();
    const site = checkout("site");
    const projectId = yield* here.project([environment]);
    const { hears, says, begins } = yield* here.agent(projectId);
    expect(yield* begins(environment)).toBeUndefined();
    expect(yield* hears("write", write(`${site}/a.ts`))).toContain(
      `This project has no folder at nimbus yet. If your task is in \`${site}\``,
    );
    expect(yield* hears("write", write(`${site}/a.ts`))).toBe("");
    expect(yield* here.listed(projectId)).toEqual([]);
    expect(yield* says("add", `${site}/src`)).toContain(
      `\`${site}\` at nimbus is a folder of this project, and the main one`,
    );
    expect(yield* begins(environment)).toEqual({ path: site, isOfProject: true });
    expect(yield* hears("write", write("src/a.ts"))).toBe("");
  }),
);

it.effect("takes what is written without a folder for where it is, also where what runs has a home of its own", () =>
  Effect.gen(function* () {
    const here = yield* makeFoldersHere();
    const ownHome = `${HOME}/.loft/link/home`;
    const { environment } = yield* here.machine("studio", { ownHome });
    const { hears } = yield* here.agent(yield* here.project([environment]));
    expect(yield* hears("write", write("a.md"))).toBe("");
    expect(yield* hears("write", write("~/plans/a.md"))).toContain(`If your task is in \`${HOME}/plans\``);
    expect(yield* hears("write", write("notes/a.md"))).toContain(`If your task is in \`${ownHome}/notes\``);
  }),
);

it.effect("begins where the agent was told, whatever a person changes, until it is told anew", () =>
  Effect.gen(function* () {
    const here = yield* makeFoldersHere();
    const { folders } = here;
    const { environment, checkout } = yield* here.machine();
    const [site, api] = [checkout("site"), checkout("api")];
    const { id: environmentId } = environment;
    const projectId = yield* here.project([environment]);
    yield* folders.add(projectId, { environmentId, path: site }, "person");
    const other = yield* folders.add(projectId, { environmentId, path: api }, "person");
    const { thread, begins, says } = yield* here.agent(projectId);
    expect(yield* begins(environment)).toMatchObject({ path: site });
    yield* folders.setMain(other.id);
    expect(yield* begins(environment)).toMatchObject({ path: site });
    // Its relative paths are from there too.
    expect(yield* folders.placed(thread, { at: undefined, paths: ["../api", "/srv", "~/x"] })).toEqual({
      at: "nimbus",
      paths: [`${site}/../api`, "/srv", "~/x"],
    });
    expect(yield* folders.tell(thread)).toContain(`\`${api}\` (main)`);
    expect(yield* begins(environment)).toMatchObject({ path: api });
    // What it says itself counts at once.
    yield* says("main", site);
    expect(yield* begins(environment)).toMatchObject({ path: site });
    expect(yield* says("remove", site)).toContain("The person added");
    expect(yield* here.listed(projectId)).toEqual([`${site} main`, api]);
  }),
);

it.effect("begins where an environment says, until the project says something nearer", () =>
  Effect.gen(function* () {
    const here = yield* makeFoldersHere();
    const { folders } = here;
    const { environment, checkout, usual } = yield* here.machine();
    const there = usual("~/work/usual");
    const projectId = yield* here.project([environment]);
    expect(yield* folders.begin(projectId, there)).toEqual({ path: "~/work/usual", isOfProject: false });
    const { hears } = yield* here.agent(projectId);
    // Single files where all begins need no word.
    expect(yield* hears("write", write("notes/a.md"))).toBe("");
    const [site, two] = [checkout("site"), checkout("two")];
    yield* folders.add(projectId, { environmentId: environment.id, path: site }, "person");
    expect(yield* folders.begin(projectId, there)).toEqual({ path: site, isOfProject: true });
    yield* folders.add(projectId, { environmentId: environment.id, path: two }, "person");
    // The one that was alone stays the main one.
    expect(yield* here.listed(projectId)).toEqual([`${site} main`, two]);
  }),
);

it.effect(
  "lets an agent take away a folder of the person only once that is gone, and not where it cannot be read",
  () =>
    Effect.gen(function* () {
      const here = yield* makeFoldersHere();
      const { environment, checkout, remove, canBeRead, answers } = yield* here.machine();
      const site = checkout("outer/site");
      const projectId = yield* here.project([environment]);
      yield* here.folders.add(projectId, { environmentId: environment.id, path: site }, "person");
      const { says } = yield* here.agent(projectId);
      expect(yield* says("remove", site)).toContain("The person added");
      remove(site);
      canBeRead(site, false);
      expect(yield* says("remove", site)).toContain("The person added");
      canBeRead(site, true);
      answers(false);
      expect(yield* says("remove", site)).toContain("does not answer");
      expect(yield* here.listed(projectId)).toEqual([`${site} main`]);
      answers(true);
      expect(yield* says("remove", site)).toContain("no folder of this project any more");
      expect(yield* here.listed(projectId)).toEqual([]);
    }),
);

it.effect("lets an agent say where it works, but not again what the person took away", () =>
  Effect.gen(function* () {
    const here = yield* makeFoldersHere();
    const { folders } = here;
    const { environment, root, checkout, folder } = yield* here.machine();
    const [site, api, own, notes] = [checkout("site"), checkout("api"), checkout("own"), folder("notes")];
    const add = { environmentId: environment.id };
    const projectId = yield* here.project([environment]);
    yield* folders.add(projectId, { ...add, path: own }, "person");
    const { says, hears } = yield* here.agent(projectId);
    // Of a checkout it is the top.
    expect(yield* says("add", `${site}/src`)).toContain(`\`${site}\``);
    expect(yield* says("main", api)).toContain("the main one there");
    yield* says("add", notes);
    expect(yield* here.listed(projectId)).toEqual([own, site, `${api} main`, `${notes} plain`]);
    const [, , taken] = yield* folders.list(projectId);
    yield* taken === undefined ? Effect.void : folders.remove(taken.id, "person");
    expect(yield* says("add", api)).toContain("The person took");
    expect(yield* says("remove", own)).toContain("The person added");
    for (const path of ["/tmp", HOME]) {
      expect(yield* says("add", path)).toContain("no folder for the work");
    }
    expect(yield* says("add", `${root}/none`)).toContain("There is no folder");
    expect(yield* hears("write", write(`${api}/a.ts`))).toBe("");
    // All that is in one is within the folders.
    folder("notes/of/today");
    expect(yield* hears("write", write(`${notes}/of/today/a.md`))).toBe("");
    yield* says("remove", site);
    expect(yield* here.listed(projectId)).toEqual([own, `${notes} plain`]);
    yield* folders.add(projectId, { ...add, path: api }, "person");
    expect(yield* here.listed(projectId)).toContain(api);
  }),
);

it.effect("takes no other folder for one that is not there, also within a checkout", () =>
  Effect.gen(function* () {
    const here = yield* makeFoldersHere();
    const { environment, checkout } = yield* here.machine();
    const site = checkout("site", "https://git.example/site.git");
    const projectId = yield* here.project([environment]);
    const look = (path: string) => here.folders.look({ environmentId: environment.id, path });
    expect(yield* Effect.flip(look(`${site}/typo`))).toMatchObject({ _tag: "FolderProblem" });
    const { says } = yield* here.agent(projectId);
    expect(yield* says("main", `${site}/typo`)).toContain(`There is no folder ${site}/typo`);
    expect(yield* here.listed(projectId)).toEqual([]);
    // One that is there leads to its checkout.
    expect(yield* look(`${site}/src`)).toMatchObject({ path: site, remote: "https://git.example/site.git" });
  }),
);

it.effect("knows a folder that a project works in also while its environment does not answer", () =>
  Effect.gen(function* () {
    const here = yield* makeFoldersHere();
    const { environment, checkout, answers } = yield* here.machine();
    const site = checkout("site");
    const projectId = yield* here.project([environment]);
    const { id: environmentId } = environment;
    yield* here.folders.add(projectId, { environmentId, path: site }, "person");
    answers(false);
    expect(yield* here.folders.look({ environmentId, path: `${site}/` })).toMatchObject({ path: site });
    expect(yield* Effect.flip(here.folders.look({ environmentId, path: `${site}/src` }))).toMatchObject({
      _tag: "EnvironmentUnavailable",
    });
  }),
);

it.effect("knows a folder on a Windows computer however an agent writes it", () =>
  Effect.gen(function* () {
    const here = yield* makeFoldersHere();
    const pc = yield* here.machine("pc", { home: "C:\\Users\\mira", root: "D:/my" });
    const project = yield* here.project([pc.environment]);
    const agent = yield* here.agent(project);
    const [tides, piers] = [pc.checkout("tides"), pc.checkout("piers")];
    yield* agent.says("add", tides);
    yield* agent.says("main", "D:\\my\\piers");
    expect(yield* here.listed(project)).toEqual(expect.arrayContaining([tides, `${piers} main`]));
    pc.remove(tides);
    expect(yield* agent.says("remove", "D:/my/tides/")).toContain("no folder of this project any more");
    expect(yield* agent.says("remove", "d:\\my\\piers")).toContain("no folder of this project any more");
    expect(yield* here.listed(project)).toEqual([]);
  }),
);

it.effect("leaves the main folder as it is when one is to be it that the person took away", () =>
  Effect.gen(function* () {
    const here = yield* makeFoldersHere();
    const { folders } = here;
    const { environment, checkout } = yield* here.machine();
    const projectId = yield* here.project([environment]);
    const add = (name: string) =>
      folders.add(projectId, { environmentId: environment.id, path: checkout(name) }, "person");
    const [site, api, docs] = [yield* add("site"), yield* add("api"), yield* add("docs")];
    yield* folders.setMain(api.id);
    yield* folders.remove(site.id, "person");
    expect(yield* Effect.flip(folders.setMain(site.id))).toMatchObject({ _tag: "NotFound" });
    expect(yield* here.listed(projectId)).toEqual([`${api.path} main`, docs.path]);
  }),
);

it.effect("asks about a worktree that was made, and reminds of one that is gone", () =>
  Effect.gen(function* () {
    const here = yield* makeFoldersHere();
    const { environment, checkout, remove } = yield* here.machine();
    const site = checkout("site");
    const projectId = yield* here.project([environment]);
    yield* here.folders.add(projectId, { environmentId: environment.id, path: site }, "person");
    const { hears, says } = yield* here.agent(projectId);
    // It is often made inside of its repository, and is a folder of its own all the same.
    const topic = checkout("site/topic");
    const added = "git worktree add -q -b topic topic";
    expect(yield* hears("bash", { command: added })).toContain(`\`${topic}\` is not one of the folders`);
    yield* says("add", topic);
    expect(yield* here.listed(projectId)).toEqual([`${site} main`, topic]);
    remove(topic);
    expect(yield* hears("bash", { command: `git worktree remove ${topic}` })).toContain(
      `\`${topic}\` is still one of the folders`,
    );
    expect(yield* says("remove", topic)).toContain("no folder of this project any more");
    expect(yield* here.listed(projectId)).toEqual([`${site} main`]);
  }),
);

it.effect("tells an agent of those that its project is inside of, and nothing without an environment", () =>
  Effect.gen(function* () {
    const here = yield* makeFoldersHere();
    const { folders } = here;
    const { environment, checkout } = yield* here.machine();
    const site = checkout("site");
    const projectId = yield* here.project([environment]);
    expect(yield* folders.told(projectId)).toContain("nimbus: none yet. Commands begin in the home folder");
    yield* folders.add(projectId, { environmentId: environment.id, path: site }, "person");
    expect(yield* folders.told(projectId)).toContain(`nimbus: \`${site}\` (main)`);
    const below = yield* folders.told(yield* here.project([environment], projectId));
    expect(below).toContain("nimbus: none yet");
    expect(below).toContain(`the work is in \`${site}\` at nimbus`);
    here.attach(projectId, []);
    expect(yield* folders.told(projectId)).toBeUndefined();
  }),
);
