// @module-tag database
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import { waitUntil } from "@loft/domain/testing/waiting";
import { onlyIn } from "@loft/domain/Zones";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import { expect, it, beforeAll } from "@effect/vitest";

import { PROGRAMS } from "../src/environments/ProgramFiles.ts";
import { HERE, makeComputerKey, makeOwnComputer } from "./support/fakes/ownComputer.ts";
import { makeMachine, setUpAsking } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";

const files = await forFile(Layer.build(NodeServices.layer));
/** What a Loft has to give for the command that adds a computer. Nobody runs it here. */
const linkDir = await forFile(
  Effect.provideContext(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folder = yield* fs.makeTempDirectory();
      yield* Effect.forEach(Object.values(PROGRAMS.loft.files), (name) =>
        fs.writeFileString(`${folder}/${name}`, name),
      );
      return folder;
    }),
    files,
  ),
);
const machine = await forFile(makeMachine);
const server = await forFile(machine.start({ LOFT_LINK_DIR: linkDir }));
// Once it is over.
beforeAll(() =>
  Effect.addFinalizer(() =>
    Effect.orDie(
      Effect.gen(function* () {
        yield* server.stop;
        yield* machine.dispose;
        yield* Effect.void;
      }),
    ),
  ),
);
const { exitOf, ask } = await forFile(setUpAsking(server));
const until = <A>(what: string, look: () => Effect.Effect<A, unknown, Scope.Scope>, isSo: (found: A) => boolean) =>
  Effect.suspend(look).pipe(waitUntil(what, isSo));
const [zone] = await forFile(ask("zones.list"));

const ownComputer = (name: string) => makeOwnComputer(server.host, name);
const waitingOne = Effect.fnUntraced(function* (key: string) {
  const all = yield* until(
    "the computer among those that wait",
    () => ask("computers.waiting"),
    (found) => found.some((one: { readonly key: string }) => one.key === key),
  );
  return all.find((one: { readonly key: string }) => one.key === key);
});
/** Called, allowed and let in. */
const allowed = Effect.fnUntraced(function* (name: string, options: { readonly home?: string } = {}) {
  const computer = yield* ownComputer(name);
  const call = yield* computer.call(options);
  yield* waitingOne(computer.key);
  const { id } = yield* ask("computers.allow", { key: computer.key, name, zones: onlyIn(zone.id) });
  yield* call.word("welcome");
  return { computer, call, id };
});
const entry = Effect.fnUntraced(function* (id: string) {
  return (yield* ask("computers.list")).find((one: { readonly environmentId: string }) => one.environmentId === id);
});

// What becomes of calls, words, keys and rules is in `computerCalls.test.ts`.

it.live("gets nothing until a person allows it, and is an environment then", () =>
  Effect.gen(function* () {
    const computer = yield* ownComputer("first");
    const call = yield* computer.call();
    yield* call.word("pair");
    const waiting = yield* waitingOne(computer.key);
    expect(waiting).toMatchObject({ name: "first", ...HERE });
    expect(waiting.code).toMatch(/^[A-Z2-7]{4}-[A-Z2-7]{4}$/);
    expect(call.heard()).toEqual(["hello", "pair"]);

    const wanted = { key: computer.key, name: "first", zones: onlyIn(zone.id), newId: crypto.randomUUID() };
    const environment = yield* ask("computers.allow", wanted);
    expect(environment).toMatchObject({ id: wanted.newId, target: { _tag: "Computer" }, zones: onlyIn(zone.id) });
    // The answer was lost, and the app asks again.
    expect(yield* ask("computers.allow", wanted)).toEqual(environment);
    yield* call.word("welcome");
    expect(yield* ask("computers.waiting")).toEqual([]);
    const late = yield* exitOf("computers.allow", { ...wanted, newId: crypto.randomUUID() });
    expect(late.cause[0].error).toMatchObject({ _tag: "NotFound" });

    expect(yield* ask("environments.status", { environmentId: environment.id })).toMatchObject({
      arch: expect.any(String),
    });
    yield* until(
      "what it said of itself",
      () => entry(environment.id),
      (one) => one.rules !== null,
    );
    expect(yield* entry(environment.id)).toMatchObject({
      state: "Connected",
      paused: null,
      trouble: null,
      rules: { folders: [], network: "off", sites: [] },
    });
  }),
);

it.live("gets in by the word of a command that the app was given", () =>
  Effect.gen(function* () {
    const { word } = yield* ask("computers.invite", { isBrought: false });
    const call = yield* Effect.flatMap(ownComputer("invited"), (given) => given.call({ invitation: word }));
    yield* call.word("welcome");
    expect(yield* ask("computers.invitation")).toMatchObject({ _tag: "Used", name: "invited", address: "127.0.0.1" });
  }),
);

it.live("tells people here and at the computer what runs there", () =>
  Effect.gen(function* () {
    const { call, id } = yield* allowed("busy");
    expect(yield* call.word("running")).toMatchObject({ commands: [] });
    const thread = yield* ask("threads.start", {
      place: { parentId: null, environmentIds: [id] },
      model: "demo/echo",
      effort: null,
      message: { text: "$ sleep 60", attachmentIds: [] },
    });
    const running = yield* until(
      "the command",
      () => ask("terminals.running", { environmentId: id }),
      (all) => all.length > 0,
    );
    expect(running).toMatchObject([{ title: "sleep 60", thread: { id: thread.id } }]);
    expect(
      yield* call.wordWhere("running", ({ commands }) => Array.isArray(commands) && commands.length > 0),
    ).toMatchObject({ commands: [{ command: "sleep 60", thread: running[0].thread.title }] });
    yield* ask("threads.stop", { threadId: thread.id });
    yield* until(
      "its end",
      () => ask("terminals.running", { environmentId: id }),
      (all) => all.length === 0,
    );
  }),
);

const FOLDER = { folders: [{ path: "/home/kim/work", access: "write" }], network: "off", sites: [] };

it.live("is removed at the computer, and what ran there is not waited for any more", () =>
  Effect.gen(function* () {
    const { call, id } = yield* allowed("left");
    const project = yield* ask("projects.create", { parentId: null, name: "Tides", settings: {} });
    yield* ask("terminals.open", { projectId: project.id, environmentId: id });
    yield* call.say({ type: "removed" });
    yield* call.over;
    yield* until(
      "its shell to be lost",
      () => ask("terminals.shells", { projectId: project.id }),
      ([shell]) => shell.state === "lost",
    );
    expect(yield* entry(id)).toMatchObject({ state: "Left" });
    yield* ask("environments.remove", { environmentId: id });
    expect(yield* entry(id)).toBeUndefined();
  }),
);

it.live("makes another key as a person wants it", () =>
  Effect.gen(function* () {
    const { call, id } = yield* allowed("renewed");
    const next = yield* makeComputerKey;
    const asking = yield* Effect.forkScoped(ask("computers.newKey", { environmentId: id }));
    yield* call.word("newKey");
    yield* call.tellNext(next);
    yield* Fiber.join(asking);
    expect(yield* entry(id)).toMatchObject({ key: next.key });
  }).pipe(Effect.scoped),
);

it.live("has large files stay where they are, and the project of a message work in the folders that it is about", () =>
  Effect.gen(function* () {
    const { call, id } = yield* allowed("dropping");
    const { fs, folder, elsewhere } = yield* Effect.provideContext(
      Effect.gen(function* () {
        const own = yield* FileSystem.FileSystem;
        return {
          fs: own,
          folder: yield* own.makeTempDirectoryScoped(),
          elsewhere: yield* own.makeTempDirectoryScoped(),
        };
      }),
      files,
    );
    const LARGE = 11 * 1024 * 1024;
    yield* fs.makeDirectory(`${folder}/site`);
    for (const at of [folder, elsewhere]) {
      yield* fs.writeFile(`${at}/talk.mov`, new Uint8Array(LARGE));
    }
    yield* fs.writeFileString(`${folder}/note.txt`, "small");
    yield* call.say({ type: "state", rules: { ...FOLDER, folders: [{ path: folder, access: "write" }] } });
    yield* until(
      "its folder",
      () => entry(id),
      (one) => one.rules?.folders.length === 1,
    );
    const link = (path: string, size: number) => ask("files.link", { environmentId: id, path, size });
    const linked = yield* link(`${folder}/talk.mov`, LARGE);
    expect(linked).toMatchObject({ name: "talk.mov", size: LARGE });
    expect(yield* ask("files.states", { ids: [linked.id] })).toMatchObject([
      { state: "Here", link: { environmentId: id, path: `${folder}/talk.mov` } },
    ]);
    // These are uploaded: a small one, one that is another by now, and one that is gone. Of another one the page is told
    // that agents do not have it.
    expect([
      yield* link(`${folder}/note.txt`, 5),
      yield* link(`${elsewhere}/talk.mov`, LARGE),
      yield* link(`${folder}/talk.mov`, LARGE + 1),
      yield* link(`${folder}/gone.mov`, LARGE),
    ]).toEqual([null, "NotGiven", null, null]);

    const threadWith = (message: object) =>
      ask("threads.start", {
        place: { parentId: null, environmentIds: [] },
        model: "demo/echo",
        effort: null,
        message: { text: "", attachmentIds: [], ...message },
      });
    const about = yield* threadWith({ folders: [{ environmentId: id, path: `${folder}/site` }] });
    expect(yield* ask("folders.list", { projectId: about.projectId })).toMatchObject([
      { environmentId: id, path: `${folder}/site`, isMain: true },
    ]);
    const project = Effect.fnUntraced(function* (projectId: string) {
      return (yield* ask("projects.list")).find((one: { readonly id: string }) => one.id === projectId);
    });
    // A linked file brings its environment along, by the zone that this ties the project to.
    const withFile = yield* threadWith({ attachmentIds: [linked.id] });
    expect([yield* project(about.projectId), yield* project(withFile.projectId)]).toMatchObject([
      { zoneId: zone.id },
      { zoneId: zone.id },
    ]);
  }),
);

it.live("takes ~ at the beginning of a path for the home folder of the person, and leaves what runs its own", () =>
  Effect.gen(function* () {
    const fs = yield* Effect.provideContext(FileSystem.FileSystem, files);
    const home = yield* fs.realPath(yield* Effect.provideContext(fs.makeTempDirectoryScoped(), files));
    const app = `${home}/work/app`;
    yield* fs.makeDirectory(app, { recursive: true });
    const { id } = yield* allowed("homely", { home });
    expect(yield* ask("environments.status", { environmentId: id })).toMatchObject({ home });

    const steps = [
      ["write", { path: "~/work/app/note.txt", content: "tides" }],
      ["edit", { path: "~/work/app/note.txt", edits: [{ oldText: "tides", newText: "high tides" }] }],
      ["bash", { cwd: "~/work/app", command: 'cp note.txt copied.txt; echo "$PWD $HOME" > ran.txt' }],
      ["copy", { from: { at: "homely", path: "~/work/app/note.txt" }, to: { at: "workspace", path: "got.txt" } }],
      ["copy", { from: { at: "workspace", path: "got.txt" }, to: { at: "homely", path: "~/work/app/back/" } }],
      ["bash", { command: `pwd > ${app}/begun.txt` }],
      ["folder", { do: "add", path: "~/work/app" }],
    ] as const;
    const thread = yield* ask("threads.start", {
      place: { parentId: null, environmentIds: [id] },
      model: "demo/echo",
      effort: null,
      message: {
        text: steps.map(([name, given]) => `! ${name} ${JSON.stringify(given)}`).join("\nthen "),
        attachmentIds: [],
      },
    });
    const folders = yield* until(
      "the folder",
      () => ask("folders.list", { projectId: thread.projectId }),
      (all) => all.length > 0,
    );
    expect(folders).toMatchObject([{ environmentId: id, path: app }]);
    const said = yield* Effect.forEach(["copied.txt", "back/got.txt", "ran.txt", "begun.txt"], (name) =>
      fs.readFileString(`${app}/${name}`),
    );
    const own = process.env["HOME"];
    expect(said).toEqual(["high tides", "high tides", `${app} ${own}\n`, `${own}\n`]);
  }).pipe(Effect.scoped),
);

it.live("reads what was dropped beside what runs, and has it taken back once each of its threads is settled", () =>
  Effect.gen(function* () {
    const { call, id } = yield* allowed("tickets");
    const { fs, folder } = yield* Effect.provideContext(
      Effect.gen(function* () {
        const own = yield* FileSystem.FileSystem;
        return { fs: own, folder: yield* own.realPath(yield* own.makeTempDirectoryScoped()) };
      }),
      files,
    );
    const LARGE = 11 * 1024 * 1024;
    const [film, holidays] = [`${folder}/film.mov`, `${folder}/holidays`];
    yield* fs.writeFile(film, new Uint8Array(LARGE));
    yield* fs.makeDirectory(holidays);
    const link = (more: object = {}) => ask("files.link", { environmentId: id, path: film, size: LARGE, ...more });
    expect(yield* link()).toBe("NotGiven");

    // The computer says it only after the page has asked.
    const linking = yield* Effect.forkChild(link({ isGiven: true }));
    const tickets = [
      { path: film, waits: true },
      { path: holidays, waits: false },
    ];
    yield* call.say({ type: "state", rules: FOLDER, tickets });
    const linked = yield* Fiber.join(linking);
    expect(linked).toMatchObject({ name: "film.mov", size: LARGE });
    // Its sandbox began before that, so it is read beside it.
    yield* call.wordWhere("open", (word) => word["beside"] === true);
    expect(yield* ask("files.states", { ids: [linked.id] })).toMatchObject([{ state: "Here" }]);

    const threadWith = (message: object) =>
      ask("threads.start", {
        place: { parentId: null, environmentIds: [] },
        model: "demo/echo",
        effort: null,
        message: { text: "", attachmentIds: [], ...message },
      });
    const about = yield* threadWith({ folders: [{ environmentId: id, path: holidays }] });
    const withFilm = yield* threadWith({ attachmentIds: [linked.id] });
    // It is there for the conversation alone.
    expect(yield* ask("folders.list", { projectId: about.projectId })).toEqual([]);
    expect((yield* entry(id)).tickets).toEqual([
      { path: film, waits: true, isUsed: true },
      { path: holidays, waits: false, isUsed: true },
    ]);

    yield* until(
      "the end of both turns",
      () => ask("threads.list"),
      (all) =>
        all
          .filter((one: { readonly id: string }) => [about.id, withFilm.id].includes(one.id))
          .every((one: { readonly state: string }) => one.state === "idle"),
    );
    const fork = yield* ask("threads.fork", { threadId: withFilm.id });
    const close = (threadId: string) => ask("threads.update", { threadId, settled: true });
    const isTakenBack = (path: string) => call.wordWhere("giveBack", (word) => word["path"] === path);
    yield* close(withFilm.id);
    yield* close(about.id);
    yield* isTakenBack(holidays);
    // The fork still reads it.
    expect(call.heard().filter((type) => type === "giveBack")).toHaveLength(1);
    yield* close(fork.id);
    yield* isTakenBack(film);
    yield* call.say({ type: "state", rules: FOLDER });
    yield* until(
      "no tickets",
      () => entry(id),
      (one) => one.tickets.length === 0,
    );
  }),
);

it.live("is made of a call, and of nothing else", () =>
  Effect.gen(function* () {
    const save = { name: "ninth", zones: onlyIn(zone.id) };
    const made = yield* exitOf("environments.create", { ...save, target: { _tag: "Computer" } });
    expect(made.cause[0].error).toMatchObject({ _tag: "Rejected" });
    const { id } = yield* allowed("tenth");
    const changed = yield* exitOf("environments.update", { ...save, environmentId: id, target: { _tag: "Local" } });
    expect(changed.cause[0].error).toMatchObject({ _tag: "Rejected" });
    const renamed = yield* ask("environments.update", { ...save, environmentId: id, target: { _tag: "Computer" } });
    expect(renamed).toMatchObject({ id, name: "ninth" });
    expect(yield* entry(id)).toMatchObject({ state: "Connected" });
  }),
);
