// @module-tag database
import { ModelId } from "@loft/domain/Model";
import { waitUntil } from "@loft/domain/testing/waiting";
import { onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { expect, it } from "@effect/vitest";

import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";
import { localAs, WITH_LOCAL } from "./support/loft/local.ts";

const machine = await forFile(makeMachine);

it.live("begins a project in the folder that was chosen for its first thread, or does not begin it", () =>
  Effect.gen(function* () {
    const server = yield* machine.start(WITH_LOCAL);
    const setup = yield* server.request("POST /api/auth/setup", {
      body: { secret: server.setupSecret(), password: PASSWORD },
    });
    const headers = { cookie: cookieOf(setup) };
    const loft = yield* server.loft(headers);

    const zones = yield* loft["zones.list"]();
    const { id: environmentId } = yield* localAs(loft, {
      name: "here",
      zones: onlyIn(...zones.map(({ id }) => id)),
    });
    const start = (text: string, folders?: ReadonlyArray<string>) =>
      loft["threads.start"]({
        place: {
          parentId: null,
          environmentIds: [environmentId],
          ...(folders === undefined ? {} : { folders: folders.map((path) => ({ environmentId, path })) }),
        },
        model: ModelId.make("demo/echo"),
        effort: null,
        message: { text, attachmentIds: [] },
      });
    const folder = `/tmp/loft-begin-${crypto.randomUUID()}`;
    const command = `mkdir -p ${folder}/app/src ${folder}/apples ${folder}/node_modules ${folder}/.kept && touch ${folder}/notes.md && git init -q ${folder}/app`;
    const first = yield* start(`! bash ${JSON.stringify({ command })}`);
    const app = { projectId: first.projectId, environmentId, path: `${folder}/app` };
    const { value: known } = yield* loft["folders.add"](app).pipe(
      Effect.filterOrFail(({ isRepository }) => isRepository),
      Effect.option,
      waitUntil(`a repository in ${app.path}`, Option.isSome),
    );

    const second = yield* start('! bash {"command": "pwd"}', [`${folder}/app/src`]);
    const folders = yield* loft["folders.list"]({ projectId: second.projectId });
    const before = (yield* loft["threads.list"]()).length;
    const refused = yield* Effect.flip(start("hello", [`${folder}/nowhere`]));
    const after = (yield* loft["threads.list"]()).length;
    const offered = yield* loft["folders.known"]({ environmentId });
    const lookIn = (path: string) => loft["folders.lookIn"]({ environmentId, path });
    const around = yield* lookIn(`${folder}/`);
    const within = yield* lookIn(`${folder}/app/src`);
    const file = yield* lookIn(`${folder}/notes.md`);
    const nowhere = yield* lookIn(`${folder}/nowhere`);
    const make = (path: string) => loft["folders.make"]({ environmentId, path: `${folder}/${path}` });
    yield* make("apples/new");
    // As the app asks again where the answer was lost.
    yield* make("apples/new");
    const madeOverFile = yield* Effect.flip(make("notes.md"));
    const deepWithin = yield* lookIn(`${folder}/apples/red/small`);
    const underFile = yield* lookIn(`${folder}/notes.md/red/small`);
    const nowhereInCheckout = yield* lookIn(`${folder}/app/red/small`);
    yield* make("pears/green/large");
    const pears = yield* lookIn(`${folder}/pears/green`);
    const madeUnderFile = yield* Effect.flip(make("notes.md/red/small"));
    const apples = yield* lookIn(`${folder}/apples`);
    yield* loft["threads.send"]({
      threadId: first.id,
      message: { text: `! bash ${JSON.stringify({ command: `rm -r ${folder}` })}`, attachmentIds: [] },
    });
    yield* server.stop;

    // Of a checkout it is the top, whichever folder in it was named.
    expect(folders).toMatchObject([{ path: known.path, isRepository: true, isMain: true }]);
    expect(refused.message).toContain(`There is no folder ${folder}/nowhere at here`);
    expect(after).toBe(before);
    expect(offered).toMatchObject([{ path: known.path, isRepository: true }]);
    expect(offered.map(({ projects }) => projects.length)).toEqual([2]);
    // Neither the file nor what a package manager keeps.
    expect(around).toMatchObject({ path: folder, checkout: null, problem: null });
    expect(around.folders).toHaveLength(3);
    expect(around.folders).toEqual(
      expect.arrayContaining([
        { name: "app", isRepository: true },
        { name: "apples", isRepository: false },
        { name: ".kept", isRepository: false },
      ]),
    );
    expect(within).toMatchObject({ checkout: `${folder}/app`, folders: [], problem: null });
    expect(file).toMatchObject({ folders: [], problem: "This is a file, not a folder", canBeMade: false });
    expect(nowhere).toMatchObject({ folders: [], problem: "This folder doesn't exist", canBeMade: true });
    expect(around.canBeMade).toBe(false);
    // What no new folder can be called.
    expect(around.others.toSorted()).toEqual(["node_modules", "notes.md"]);
    expect(deepWithin).toMatchObject({ problem: "This folder doesn't exist", canBeMade: true, checkout: null });
    expect(underFile).toMatchObject({ problem: "This folder doesn't exist", canBeMade: false });
    // It is the checkout that a project would work in.
    expect(nowhereInCheckout).toMatchObject({ canBeMade: true, checkout: `${folder}/app` });
    expect(pears.folders).toEqual([{ name: "large", isRepository: false }]);
    expect([madeOverFile, madeUnderFile]).toMatchObject([{ _tag: "FolderProblem" }, { _tag: "FolderProblem" }]);
    expect(apples.folders).toEqual([{ name: "new", isRepository: false }]);
  }),
);
