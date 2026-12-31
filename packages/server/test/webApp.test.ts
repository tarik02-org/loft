// @module-tag database
import { failureOf } from "@loft/domain/testing/forFile";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";

import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";

const SECRET = "not for the web";
const DRESS = `document.documentElement.dataset.dark = "";`;
const PAGE = `<title>Loft</title><script>${DRESS}</script><script type="module" src="/assets/main-abc123.js"></script>`;
const SCRIPT = "start();".repeat(100);
const DOCS = {
  "index.html": "<h1>Docs</h1>",
  "index.md": "# Docs",
  "guide/tides.html": "<h1>Tides</h1>".repeat(100),
  "guide/tides.md": "# Tides",
  "style.css": "main {}",
};
const compressed = (text: string, format: "brotli" | "gzip") =>
  Effect.promise(() => new Response(new Blob([text]).stream().pipeThrough(new CompressionStream(format))).bytes());
/** A built app in a folder, with a file beside the folder that nobody may get. */
const built = await forFile(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectory();
    yield* fs.makeDirectory(`${folder}/web/assets`, { recursive: true });
    yield* fs.makeDirectory(`${folder}/empty`);
    yield* fs.writeFileString(`${folder}/web/index.html`, PAGE);
    yield* fs.writeFileString(`${folder}/web/manifest.webmanifest`, "{}");
    yield* fs.writeFileString(`${folder}/web/sw.js`, "work()");
    yield* fs.writeFileString(`${folder}/web/assets/font-abc123.woff2`, "font");
    yield* fs.writeFileString(`${folder}/web/assets/code-abc123.wasm`, "code");
    // As the build leaves them.
    for (const [name, format] of [
      [".br", "brotli"],
      [".gzip", "gzip"],
    ] as const) {
      yield* fs.makeDirectory(`${folder}/web/${name}/assets`, { recursive: true });
      yield* fs.writeFile(`${folder}/web/${name}/index.html`, yield* compressed(PAGE, format));
      yield* fs.writeFile(`${folder}/web/${name}/assets/main-abc123.js`, yield* compressed(SCRIPT, format));
    }
    yield* fs.writeFileString(`${folder}/web/robots.txt`, "none");
    yield* fs.makeDirectory(`${folder}/web/docs/guide`, { recursive: true });
    yield* fs.makeDirectory(`${folder}/web/.br/docs/guide`, { recursive: true });
    for (const [name, text] of Object.entries(DOCS)) {
      yield* fs.writeFileString(`${folder}/web/docs/${name}`, text);
    }
    yield* fs.writeFile(
      `${folder}/web/.br/docs/guide/tides.html`,
      yield* compressed(DOCS["guide/tides.html"], "brotli"),
    );
    yield* fs.writeFileString(`${folder}/web/assets/main-abc123.js`, SCRIPT);
    yield* fs.writeFileString(`${folder}/secret.txt`, SECRET);
    return folder;
  }).pipe(Effect.provide(NodeServices.layer)),
);

const machine = await forFile(makeMachine);
const server = await forFile(machine.start({ LOFT_WEB_DIR: `${built}/web` }));
const get = Effect.fnUntraced(function* (path: string, headers: Record<string, string> = { accept: "text/html" }) {
  const answer = yield* server.request(`GET ${path}`, { headers });
  return { status: answer.status, text: answer.text, cached: answer.cached };
});

const APP = { status: 200, text: PAGE, cached: "no-cache" };

it.live("serves the app to everybody, on every page of it", () =>
  Effect.gen(function* () {
    for (const path of ["/", "/index.html", "/threads/00000000-0000-4000-8000-000000000000", "/?settings=general"]) {
      expect([path, yield* get(path)]).toEqual([path, APP]);
    }
    expect(yield* get("/robots.txt")).toMatchObject({ status: 200, text: "none", cached: "no-cache" });
  }),
);

it.live("has browsers keep what never changes, and says when it is gone", () =>
  Effect.gen(function* () {
    const script = yield* get("/assets/main-abc123.js", {});
    expect(script).toEqual({ status: 200, text: SCRIPT, cached: "public, max-age=31536000, immutable" });
    // The page in its place would be taken for the script, for a year.
    expect(yield* get("/assets/main-older.js")).toMatchObject({ status: 404, text: "" });
  }),
);

/** As a browser does, which reads what is compressed. */
const fetched = Effect.fnUntraced(function* (path: string, headers: Record<string, string> = {}, method = "GET") {
  const answer = yield* Effect.promise(() =>
    fetch(`http://${server.host}${path}`, { method, headers: { accept: "text/html", ...headers } }),
  );
  const said = (name: string) => answer.headers.get(name);
  return {
    status: answer.status,
    text: yield* Effect.promise(() => answer.text()),
    encoding: said("content-encoding"),
    length: Number(said("content-length")),
    type: said("content-type"),
    vary: said("vary"),
    etag: said("etag") ?? "",
    said,
  };
});

it.live("sends what the build compressed, as the browser can read it", () =>
  Effect.gen(function* () {
    const script = "/assets/main-abc123.js";
    for (const [accepted, encoding] of [
      ["gzip, deflate, br, zstd", "br"],
      ["gzip, br;q=0", "gzip"],
      ["GZIP;q=0.5", "gzip"],
      ["*", "br"],
      ["identity", null],
      ["br;q=0, *;q=0", null],
    ] as const) {
      for (const [path, text, type] of [
        [script, SCRIPT, "text/javascript"],
        ["/", PAGE, "text/html"],
        ["/threads/1?draft=true", PAGE, "text/html"],
      ] as const) {
        const answer = yield* fetched(path, { "accept-encoding": accepted });
        expect([accepted, path, answer]).toMatchObject([
          accepted,
          path,
          { status: 200, text, encoding, vary: "Accept-Encoding", type: expect.stringContaining(type) },
        ]);
      }
    }
    expect((yield* fetched(script, { "accept-encoding": "br" })).length).toBeLessThan(SCRIPT.length);
    // Too small to be worth it, so there is only the file itself.
    expect(yield* fetched("/robots.txt", { "accept-encoding": "br" })).toMatchObject({ text: "none", encoding: null });
    expect((yield* fetched("/assets/main-older.js", { "accept-encoding": "br" })).status).toBe(404);
  }),
);

it.live("sends nothing twice that the browser has, and tells the encodings apart", () =>
  Effect.gen(function* () {
    for (const path of ["/", "/assets/main-abc123.js"]) {
      const [small, plain] = [
        yield* fetched(path, { "accept-encoding": "br" }),
        yield* fetched(path, { "accept-encoding": "identity" }),
      ];
      expect(small.etag).not.toBe(plain.etag);
      const same = yield* fetched(path, { "accept-encoding": "br", "if-none-match": small.etag });
      expect(same).toMatchObject({ status: 304, text: "", etag: small.etag, vary: "Accept-Encoding" });
      expect((yield* fetched(path, { "accept-encoding": "br", "if-none-match": plain.etag })).status).toBe(200);
    }
  }),
);

it.live("says what each file is, and answers questions about it without the file", () =>
  Effect.gen(function* () {
    for (const [path, type] of [
      ["/manifest.webmanifest", "application/manifest+json"],
      ["/assets/font-abc123.woff2", "font/woff2"],
      ["/assets/code-abc123.wasm", "application/wasm"],
      ["/sw.js", "text/javascript; charset=utf-8"],
    ] as const) {
      expect([path, (yield* fetched(path)).type]).toEqual([path, type]);
    }
    const [head, whole] = [yield* fetched("/", {}, "HEAD"), yield* fetched("/")];
    expect(head).toMatchObject({ status: 200, text: "", length: whole.length, etag: whole.etag });
    // Browsers ask each time whether there is a newer worker.
    expect((yield* fetched("/sw.js")).said("cache-control")).toBe("no-cache");
  }),
);

it.live("runs only its own scripts, and in no other page", () =>
  Effect.gen(function* () {
    const page = yield* fetched("/threads/1");
    const policy = page.said("content-security-policy") ?? "";
    const digest = new Uint8Array(
      yield* Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(DRESS))),
    );
    const hash = btoa(String.fromCharCode(...digest));
    expect(policy).toMatch(/script-src 'self' /);
    expect(policy).toContain(`'sha256-${hash}'`);
    expect(policy).not.toMatch(/script-src[^;]*'unsafe-(?:inline|eval)'/);
    expect(policy).toContain("frame-ancestors 'none'");
    for (const path of ["/", "/assets/main-abc123.js", "/robots.txt"]) {
      const { said } = yield* fetched(path);
      expect([path, said("x-content-type-options")]).toEqual([path, "nosniff"]);
      expect([path, said("referrer-policy")]).toEqual([path, "same-origin"]);
      expect([path, said("x-dns-prefetch-control")]).toEqual([path, "off"]);
    }
  }),
);

it.live("never answers for the API with the app", () =>
  Effect.gen(function* () {
    for (const path of ["/api", "/api/", "/api/nothing", "/api/nothing/here?a=b", "/api?a=b"]) {
      expect([path, (yield* get(path)).status, (yield* get(path)).text]).toEqual([path, 404, ""]);
    }
    expect((yield* get("/api/rpc")).status).toBe(401);
    expect((yield* server.request("POST /threads/1")).status).toBe(404);
  }),
);

it.live("gives no file from outside of the folder", () =>
  Effect.gen(function* () {
    for (const path of [
      "/../secret.txt",
      "/%2e%2e/secret.txt",
      "/..%2fsecret.txt",
      "/assets/../../secret.txt",
      "/assets/%2e%2e%2f%2e%2e%2fsecret.txt",
      `//${built}/secret.txt`,
      `/%2f${built.slice(1)}/secret.txt`,
      "/..%5csecret.txt",
      "/secret.txt%00",
    ]) {
      const { status, text } = yield* get(path, {});
      expect([path, status]).toEqual([path, 404]);
      expect(text).not.toContain(SECRET);
    }
  }),
);

it.live("shows the documentation to everybody, as a page or as Markdown", () =>
  Effect.gen(function* () {
    const [page, text] = ["text/html; charset=utf-8", "text/markdown; charset=utf-8"];
    const [either, one] = ["Accept, Accept-Encoding", "Accept-Encoding"];
    for (const [path, accept, body, type, vary] of [
      ["/docs/", "*/*", DOCS["index.html"], page, either],
      ["/docs/?a=b.md", "text/markdown", DOCS["index.md"], text, either],
      ["/docs/guide/tides", "text/html,*/*;q=0.8", DOCS["guide/tides.html"], page, either],
      ["/docs/guide/tides", "text/markdown, */*;q=0.1", DOCS["guide/tides.md"], text, either],
      ["/docs/guide/tides.md", "text/html", DOCS["guide/tides.md"], text, one],
      ["/docs/style.css", "text/css", DOCS["style.css"], "text/css; charset=utf-8", one],
    ] as const) {
      expect([path, accept, yield* fetched(path, { accept })]).toMatchObject([
        path,
        accept,
        { status: 200, text: body, type, vary },
      ]);
    }
    const seen = yield* fetched("/docs/guide/tides", { "accept-encoding": "br" });
    expect(seen).toMatchObject({ encoding: "br", text: DOCS["guide/tides.html"] });
    expect(seen.said("cache-control")).toBe("no-cache");
    expect(seen.said("content-security-policy")).toContain("default-src 'none'");
    // The links between the pages go from the folder.
    const bare = yield* Effect.promise(() => fetch(`http://${server.host}/docs?a=b`, { redirect: "manual" }));
    expect([bare.status, bare.headers.get("location")]).toEqual([302, "/docs/"]);
    // Whoever looks by another address has it too: it says nothing about this Loft.
    const elsewhere = yield* server.request("GET /docs/", { headers: { host: "10.0.0.7:4400" } });
    expect(elsewhere.status).toBe(200);
  }),
);

it.live("has nothing else under the address of the documentation, neither the app nor other files", () =>
  Effect.gen(function* () {
    for (const path of [
      "/docs/guide",
      "/docs/guide/",
      "/docs/guide/tides/",
      "/docs/guide/waves",
      "/docs/guide/waves.md",
      "/docs/..%2findex.html",
      "/docs/..%2findex",
      "/docs/%2e%2e%2f%2e%2e%2fsecret.txt",
      `/docs/%2f${built.slice(1)}/secret.txt`,
      "/docs/..%5c..%5csecret.txt",
      "/docs/guide/tides.md%00",
    ]) {
      const { status, text } = yield* get(path);
      expect([path, status]).toEqual([path, 404]);
      expect(text).toBe("There is no such page. All pages: /docs/");
    }
    expect(yield* get("/docsify")).toEqual(APP);
  }),
);

it.live("logs a link to itself when nobody said where it is", () =>
  Effect.gen(function* () {
    expect(server.setupLink()).toMatch(/^http:\/\/localhost:4400\/#setup=/);
    const setup = yield* server.request("POST /api/auth/setup", {
      body: { secret: server.setupSecret(), password: PASSWORD },
    });
    const loft = yield* server.loft({ cookie: cookieOf(setup) });
    const [seen] = yield* Stream.runCollect(Stream.take(loft["diagnostics.watch"](), 1));
    expect(seen?.version).toBe("dev");
  }),
);

it.live("has no pages without the folder, and does not start with one that has no app", () =>
  Effect.gen(function* () {
    const bare = yield* machine.start({ LOFT_VERSION: "1.2.3" });
    expect((yield* bare.request("GET /", { headers: { accept: "text/html" } })).status).toBe(404);
    expect(bare.routes).not.toContain("GET /*");
    // Whoever was here when it had the app still has a worker, which takes itself away with this one.
    const worker = yield* bare.request("GET /sw.js");
    expect(worker).toMatchObject({ status: 200, cached: "no-store" });
    expect(worker.text).toContain("registration.unregister()");
    yield* bare.stop;
    expect(yield* failureOf(machine.start({ LOFT_WEB_DIR: `${built}/empty` }))).toContain("LOFT_WEB_DIR");
  }),
);
