// @module-tag database
import { waitUntil } from "@loft/domain/testing/waiting";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { expect, it } from "@effect/vitest";

import { forFile } from "./support/forFile.ts";
import { WITH_LOCAL } from "./support/loft/local.ts";
import { makeMachine, setUpAsking, signIn, cookieOf } from "./support/loft/apiServer.ts";
import type { Server } from "./support/loft/apiServer.ts";
import { call } from "./support/plain.ts";

const partOf = (name: string) => `/assets/index-${name.padEnd(8, "0")}.js`;
const page = (name: string, api: string) =>
  `<meta name="loft-api" content="${api}"><title>${name}</title><script type="module" src="${partOf(name)}"></script>`;

/** Builds of the app, by the names of their folders. All but `other` make the same requests. */
const built = await forFile(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectory();
    for (const [name, api] of [
      ["own", "a"],
      ["newer", "a"],
      ["lights", "a"],
      ["boats", "a"],
      ["other", "b"],
    ] as const) {
      yield* fs.makeDirectory(`${folder}/${name}/assets`, { recursive: true });
      yield* fs.writeFileString(`${folder}/${name}/index.html`, page(name, api));
      yield* fs.writeFileString(`${folder}/${name}/about.json`, JSON.stringify({ branch: name, commit: "c0ffee1" }));
      yield* fs.writeFileString(`${folder}/${name}/sw.js`, `work("${name}")`);
      yield* fs.writeFileString(`${folder}/${name}${partOf(name)}`, `start("${name}")`);
    }
    return folder;
  }).pipe(Effect.provide(NodeServices.layer)),
);
const envWith = (app: string) => ({ ...WITH_LOCAL, LOFT_WEB_DIR: `${built}/${app}` });
type Asking = Effect.Success<ReturnType<typeof setUpAsking>>;

/** What whoever opens the server is shown. */
const shownBy = Effect.fnUntraced(function* (server: Server) {
  const answer = yield* Effect.promise(() =>
    fetch(`http://${server.host}/threads/1`, { headers: { accept: "text/html" } }),
  );
  const text = yield* Effect.promise(() => answer.text());
  return { title: /<title>(.*)<\/title>/.exec(text)?.[1], isOfAgent: answer.headers.has("loft-app-build") };
});

const agree = ({ ask }: Asking, requestId: string) =>
  ask("requests.answer", { requestId, answer: { _tag: "Approved" } });

/** Has an agent bring a build, and answers what it is told. The person says yes, if they are asked. */
const bring = Effect.fnUntraced(function* (asking: Asking, name: string, asked: typeof agree = agree) {
  const { ask } = asking;
  const local = (yield* ask("environments.list")).find(
    ({ target }: { readonly target: { readonly _tag: string } }) => target._tag === "Local",
  );
  const { id } = yield* ask("threads.start", {
    place: { parentId: null, environmentIds: [local.id] },
    model: "demo/echo",
    effort: null,
    message: { text: call("run_build", { path: `${built}/${name}`, what: `The ${name}` }), attachmentIds: [] },
  });
  const isMine = ({ threadId }: { readonly threadId: string }) => threadId === id;
  const [request] = yield* Effect.all([
    Effect.map(ask("requests.open"), (all) => all.find(isMine)),
    Effect.map(ask("threads.list"), (all) => all.find((one: { readonly id: string }) => one.id === id)),
  ]).pipe(waitUntil("a question or the end", ([open, now]) => open !== undefined || now?.state === "idle"));
  if (request !== undefined) {
    expect(request.ask).toMatchObject({
      _tag: "Install",
      of: { _tag: "Build", isApp: true, branch: name, version: null, migrations: [] },
    });
    yield* asked(asking, request.id);
  }
  const { turns } = yield* ask("threads.turns", { threadId: id, before: 1000 }).pipe(
    waitUntil("the result", (all) => JSON.stringify(all).includes(`"_tag":"ToolResult"`)),
  );
  const items = turns.flatMap((turn: { readonly items: ReadonlyArray<unknown> }) => turn.items);
  const positions = items.map(({ position }: { readonly position: number }) => position);
  const heads = yield* ask("threads.heads", { threadId: id, positions });
  return heads.find((one: { readonly content: { readonly _tag: string } }) => one.content._tag === "ToolResult").content
    .text;
});

it.live("shows an app that an agent has made, without another server, until the person goes back", () =>
  Effect.gen(function* () {
    const machine = yield* makeMachine;
    const server = yield* machine.start(envWith("own"));
    const asking = yield* setUpAsking(server);
    const { ask, headers } = asking;
    const get = (path: string) => server.request(`GET ${path}`, { headers });
    expect(yield* shownBy(server)).toEqual({ title: "own", isOfAgent: false });

    // Its requests are not those of this server, and nobody is asked for it.
    expect(yield* bring(asking, "other")).toContain("pnpm bundle");
    expect(yield* shownBy(server)).toEqual({ title: "own", isOfAgent: false });

    expect(yield* bring(asking, "lights")).toContain("/back");
    expect(yield* shownBy(server)).toEqual({ title: "lights", isOfAgent: true });
    expect((yield* ask("updates.state")).build).toMatchObject({ isApp: true, branch: "lights", what: "The lights" });
    // Pages of the one before go on, and no other worker comes into a browser.
    expect((yield* get(partOf("own"))).text).toBe(`start("own")`);
    expect((yield* get("/sw.js")).text).toBe(`work("own")`);

    yield* ask("updates.goBack");
    expect(yield* shownBy(server)).toEqual({ title: "own", isOfAgent: false });
    expect((yield* get(partOf("lights"))).text).toBe(`start("lights")`);
    expect((yield* ask("updates.state")).build).toBeNull();
    expect((yield* get("/back")).status).toBe(303);
  }),
);

it.live("takes its question back once developer mode is turned off, and runs nothing", () =>
  Effect.gen(function* () {
    const machine = yield* makeMachine;
    const server = yield* machine.start(envWith("own"));
    const asking = yield* setUpAsking(server);
    const told = yield* bring(asking, "lights", ({ headers }) =>
      server.request("DELETE /api/auth/developer-mode", { headers }),
    );
    expect(told).toContain("developer mode off");
    expect(yield* asking.ask("requests.open")).toEqual([]);
    expect(yield* shownBy(server)).toEqual({ title: "own", isOfAgent: false });
  }),
);

it.live("leads back by an address of the server, for who is signed in and comes from its own page", () =>
  Effect.gen(function* () {
    const machine = yield* makeMachine;
    const server = yield* machine.start(envWith("own"));
    const asking = yield* setUpAsking(server);
    const { headers } = asking;
    yield* bring(asking, "lights");
    // One takes the place of the other.
    yield* bring(asking, "boats");
    expect(yield* shownBy(server)).toEqual({ title: "boats", isOfAgent: true });
    expect((yield* server.request("GET /back", { headers })).text).toContain("Go back");
    expect((yield* server.request("POST /back")).status).toBe(401);
    const elsewhere = { ...headers, origin: "https://harbour.example" };
    expect((yield* server.request("POST /back", { headers: elsewhere })).status).toBe(403);
    expect(yield* shownBy(server)).toEqual({ title: "boats", isOfAgent: true });
    expect((yield* server.request("POST /back", { headers })).status).toBe(303);
    expect(yield* shownBy(server)).toEqual({ title: "own", isOfAgent: false });
  }),
);

it.live("goes on with it after a restart, and ends it with another app of its own, for good", () =>
  Effect.gen(function* () {
    const machine = yield* makeMachine;
    const first = yield* machine.start(envWith("own"));
    yield* bring(yield* setUpAsking(first), "lights");
    yield* first.stop;
    const again = yield* machine.start(envWith("own"));
    expect(yield* shownBy(again)).toEqual({ title: "lights", isOfAgent: true });
    yield* again.stop;
    const newer = yield* machine.start(envWith("newer"));
    expect(yield* shownBy(newer)).toEqual({ title: "newer", isOfAgent: false });
    yield* newer.stop;
    const before = yield* machine.start(envWith("own"));
    expect(yield* shownBy(before)).toEqual({ title: "own", isOfAgent: false });
    const headers = { cookie: cookieOf(yield* signIn(before)) };
    expect((yield* before.request("GET /back", { headers })).status).toBe(303);
  }),
);
