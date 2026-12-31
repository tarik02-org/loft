// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import { expect, it } from "@effect/vitest";

import { goneOf } from "../src/http/keptFiles.ts";
import { forFile } from "./support/forFile.ts";
import { makeMachine } from "./support/loft/apiServer.ts";

const DAY = 86_400_000;
const NOW = 100 * DAY;
const version = (id: string, days: number, files: Record<string, number>) => ({
  id,
  files,
  servedAt: NOW - days * DAY,
});
const ids = (all: ReturnType<typeof goneOf>) => all.map(({ id }) => id).toSorted();

it("lets go of what nobody has served for two weeks, but for the last three", () => {
  const small = { a: 1 };
  const [now, last, old, older] = [
    version("now", 0, small),
    version("last", 40, small),
    version("old", 50, small),
    version("older", 60, small),
  ];
  expect(ids(goneOf([older, old, now, last], NOW))).toEqual(["older"]);
  expect(ids(goneOf([now, version("a", 1, small), version("b", 5, small), version("c", 13, small)], NOW))).toEqual([]);
});

it("lets go of the oldest where there is no room for all, counts each file once, and keeps the last two", () => {
  const all = [
    version("now", 0, { libraries: 60, now: 30 }),
    version("last", 1, { libraries: 60, last: 30 }),
    version("old", 2, { libraries: 60, old: 30 }),
    version("older", 3, { libraries: 60, older: 5 }),
  ];
  // 60 for the libraries, 30 for each of three, and 5.
  expect(ids(goneOf(all, NOW, 155))).toEqual([]);
  expect(ids(goneOf(all, NOW, 150))).toEqual(["older"]);
  // The older one would fit, but an older one never outlives a newer one.
  expect(ids(goneOf(all, NOW, 125))).toEqual(["old", "older"]);
  expect(ids(goneOf(all, NOW, 10))).toEqual(["old", "older"]);
});

const PART = "/assets/index-aaaa1111.js";
const NEWER = "/assets/index-bbbb2222.js";
const SHARED = "/assets/libraries-cccc3333.js";
const page = (entry: string) => `<title>Loft</title><script type="module" src="${entry}"></script>`;
/** Two versions of the app, with one file that both have. */
const built = await forFile(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectory();
    for (const [name, entry] of [
      ["old", PART],
      ["new", NEWER],
    ] as const) {
      yield* fs.makeDirectory(`${folder}/${name}/.br/assets`, { recursive: true });
      yield* fs.makeDirectory(`${folder}/${name}/assets`);
      yield* fs.writeFileString(`${folder}/${name}/index.html`, page(entry));
      yield* fs.writeFileString(`${folder}/${name}${entry}`, `start("${name}")`);
      yield* fs.writeFileString(`${folder}/${name}/.br${entry}`, `small ${name}`);
      yield* fs.writeFileString(`${folder}/${name}${SHARED}`, "libraries");
    }
    return folder;
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.live("gives a page the parts of its version from either of two servers, and each server its own page", () =>
  Effect.gen(function* () {
    const machine = yield* makeMachine;
    const old = yield* machine.start({ LOFT_WEB_DIR: `${built}/old` });
    const next = yield* machine.start({ LOFT_WEB_DIR: `${built}/new` });
    for (const server of [old, next]) {
      const get = (path: string, headers = {}) => server.request(`GET ${path}`, { headers });
      expect([(yield* get(PART)).text, (yield* get(NEWER)).text]).toEqual([`start("old")`, `start("new")`]);
      expect((yield* get(PART, { "accept-encoding": "br" })).status).toBe(200);
      expect(yield* get(SHARED)).toMatchObject({ status: 200, cached: "public, max-age=31536000, immutable" });
    }
    const pages = yield* Effect.forEach([old, next], (server) =>
      Effect.map(server.request("GET /", { headers: { accept: "text/html" } }), ({ text }) => text),
    );
    expect(pages).toEqual([page(PART), page(NEWER)]);
    // The old one goes, and a page of it goes on.
    yield* old.stop;
    expect((yield* next.request(`GET ${PART}`)).text).toBe(`start("old")`);
  }),
);

it.live("keeps nothing that has no name of a part, and gives no other file of the folder", () =>
  Effect.gen(function* () {
    const machine = yield* makeMachine;
    const server = yield* machine.start({ LOFT_WEB_DIR: `${built}/old` });
    const kept = `${machine.dataDir}/web/files`;
    yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.writeFileString(`${kept}/assets/notes.js`, "somebody's");
      yield* fs.writeFileString(`${kept}/index.html`, "another page");
      yield* fs.writeFileString(`${kept}/robots.txt`, "others");
    }).pipe(Effect.provide(NodeServices.layer));
    for (const path of ["/assets/notes.js", "/robots.txt", "/assets/..%2f..%2fversions"]) {
      expect((yield* server.request(`GET ${path}`)).text).not.toMatch(/somebody|others/);
    }
    expect((yield* server.request("GET /threads/1", { headers: { accept: "text/html" } })).text).toBe(page(PART));
  }),
);

it.live("starts and serves its own files where it cannot keep any", () =>
  Effect.gen(function* () {
    const machine = yield* makeMachine;
    // Something else stands where the folder would be.
    yield* Effect.flatMap(FileSystem.FileSystem, (fs) => fs.writeFileString(`${machine.dataDir}/web`, "")).pipe(
      Effect.provide(NodeServices.layer),
    );
    const server = yield* machine.start({ LOFT_WEB_DIR: `${built}/old` });
    expect((yield* server.request(`GET ${PART}`)).text).toBe(`start("old")`);
    expect((yield* server.request(`GET ${NEWER}`)).status).toBe(404);
  }),
);

/** As it finds what plugins share with the app. */
const mapOf = (build: string) => `{"imports":{"@loft/shared":"/assets/shared-${build}.js"}}`;
const pageOf = (build: string) => `<title>Loft</title><script type="importmap">${mapOf(build)}</script>`;

it.live("lets in the import map of the page that a browser has, whatever build comes into the folder", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const digest = yield* Digest.Digest;
    const web = `${yield* fs.makeTempDirectoryScoped()}/web`;
    const build = Effect.fnUntraced(function* (name: string) {
      yield* fs.remove(web, { recursive: true, force: true });
      yield* fs.makeDirectory(`${web}/assets`, { recursive: true });
      yield* fs.writeFileString(`${web}/index.html`, pageOf(name));
    });
    const allowed = Effect.fnUntraced(function* (name: string) {
      const hash = yield* digest.digest(Digest.sha256, new TextEncoder().encode(mapOf(name)));
      return `'sha256-${Base64.encode(hash)}'`;
    });
    /** What a browser keeps of the page. An answer that it has the newest one brings only headers. */
    let kept: { readonly text: string; readonly headers: Record<string, string> } = { text: "", headers: {} };
    const open = Effect.fnUntraced(function* (host: string) {
      const { etag, "last-modified": modified } = kept.headers;
      const answer = yield* Effect.promise(() =>
        fetch(`http://${host}/`, {
          headers: {
            accept: "text/html",
            ...(etag === undefined ? {} : { "if-none-match": etag }),
            ...(modified === undefined ? {} : { "if-modified-since": modified }),
          },
        }),
      );
      const text = yield* Effect.promise(() => answer.text());
      const headers = Object.fromEntries(answer.headers);
      kept = answer.status === 304 ? { ...kept, headers: { ...kept.headers, ...headers } } : { text, headers };
      return { text: kept.text, policy: kept.headers["content-security-policy"] };
    });
    const whole = Effect.fnUntraced(function* (name: string) {
      return { text: pageOf(name), policy: expect.stringContaining(yield* allowed(name)) };
    });

    const machine = yield* makeMachine;
    yield* build("aaaa1111");
    const old = yield* machine.start({ LOFT_WEB_DIR: web });
    expect(yield* open(old.host)).toEqual(yield* whole("aaaa1111"));
    yield* build("bbbb2222");
    // It goes on with its own page, whose parts are kept.
    expect(yield* open(old.host)).toEqual(yield* whole("aaaa1111"));
    yield* old.stop;
    const next = yield* machine.start({ LOFT_WEB_DIR: web });
    expect(yield* open(next.host)).toEqual(yield* whole("bbbb2222"));
    expect(yield* open(next.host)).toEqual(yield* whole("bbbb2222"));

    // As a browser asks that has the page from before, with the policy of another one.
    const { mtime } = yield* fs.stat(`${web}/index.html`);
    kept = { text: "", headers: { "last-modified": Option.getOrThrow(mtime).toUTCString() } };
    expect(yield* open(next.host)).toEqual(yield* whole("bbbb2222"));
  }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, NodeCrypto.layer])),
);
