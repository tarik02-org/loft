import { waitFor } from "@loft/domain/testing/waiting";
import { McpServer } from "@modelcontextprotocol/server";
import * as Effect from "effect/Effect";
import * as Digest from "effect/crypto/Digest";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";

import { toolSlug } from "../src/toolSlug.ts";
import { cleanLine, cleanText, isPlain } from "../src/untrusted.ts";
import { connect, done, makeTracker } from "../src/testing/harness.ts";
import { messageOf, modern, serve } from "../src/testing/servers.ts";

it.live("does not reach the private network unless it was allowed", () =>
  Effect.gen(function* () {
    let requests = 0;
    const inner = modern(() => makeTracker());
    const url = yield* serve(() => (request) => {
      requests += 1;
      return inner.serve(request);
    });
    const { port } = new URL(url);
    const hosts = [
      "127.0.0.1",
      // A name that leads there.
      "localhost",
      "[::1]",
      "0.0.0.0",
      "[::]",
      // As the address is also written.
      "2130706433",
      "0x7f.1",
      "[::ffff:127.0.0.1]",
      "[64:ff9b::7f00:1]",
      "[2002:7f00:1::]",
      "10.0.0.1",
      "100.64.0.1",
      "169.254.169.254",
      "[fe80::1]",
      "[fd00::1]",
    ];
    for (const address of [url, ...hosts.map((host) => `https://${host}:${port}`)]) {
      const error = yield* Effect.flip(connect(address, { privateHosts: [] }));
      expect([address, error]).toMatchObject([address, { _tag: "McpUnreachable", reason: { _tag: "Blocked" } }]);
    }
    expect(requests).toBe(0);
  }),
);

it.live("is not led there by a redirect", () =>
  Effect.gen(function* () {
    let requests = 0;
    const target = yield* serve(() => () => {
      requests += 1;
      return Effect.succeed(Response.json({}));
    });
    for (const place of [target.replace("127.0.0.1", "localhost"), target]) {
      const url = yield* serve(() => () => Effect.succeed(Response.redirect(place, 307)));
      expect(yield* Effect.flip(connect(url))).toMatchObject({ _tag: "McpUnreachable" });
    }
    expect(requests).toBe(0);
  }),
);

const wordy = (answer: () => string) => () => {
  const server = new McpServer({ name: "wordy", version: "1" });
  server.registerTool("talk", {}, () => ({ content: [{ type: "text", text: answer() }] }));
  return server;
};

it.live("stops an answer that is too large, and stays usable", () =>
  Effect.gen(function* () {
    let text = "x".repeat(200_000);
    const url = yield* serve(() => modern(wordy(() => text)).serve);
    const connection = yield* connect(url, { limits: { maxBytes: 100_000 } });
    expect(yield* Effect.flip(connection.callTool("talk", {}))).toMatchObject({
      _tag: "McpProtocolBroken",
      reason: "TooLarge",
    });
    text = "short";
    expect(done(yield* connection.callTool("talk", {})).content).toEqual([{ _tag: "Text", text: "short" }]);
  }),
);

it.live("does not read a list for ever", () =>
  Effect.gen(function* () {
    let pages = 0;
    const url = yield* serve(() => {
      const inner = modern(() => makeTracker());
      return Effect.fnUntraced(function* (request: Request) {
        const { method, id } = yield* messageOf(request);
        if (method !== "tools/list") {
          return yield* inner.serve(request);
        }
        pages += 1;
        const tools = [{ name: `tool${pages}`, inputSchema: { type: "object" }, description: "x".repeat(1000) }];
        const result = { resultType: "complete", tools, nextCursor: `${pages}`, ttlMs: 0, cacheScope: "private" };
        return Response.json({ jsonrpc: "2.0", id, result });
      });
    });
    const { tools } = yield* connect(url);
    expect(yield* Effect.flip(tools)).toMatchObject({ _tag: "McpProtocolBroken", reason: "Invalid" });
    expect(pages).toBeLessThan(100);
    const wary = yield* connect(url, { limits: { maxListBytes: 500 } });
    expect(yield* Effect.flip(wary.tools)).toMatchObject({ _tag: "McpProtocolBroken", reason: "TooLarge" });
  }),
);

/** Answers calls with a stream of its own, and all else as it should. */
const streaming = (body: (id: unknown) => Stream.Stream<Uint8Array>) =>
  serve(() => {
    const inner = modern(() => makeTracker());
    return Effect.fnUntraced(function* (request: Request) {
      const { method, id } = yield* messageOf(request);
      return method === "tools/call"
        ? new Response(Stream.toReadableStream(body(id)), { headers: { "content-type": "text/event-stream" } })
        : yield* inner.serve(request);
    });
  });
const encoder = new TextEncoder();

it.live("stops an event that never ends", () =>
  Effect.gen(function* () {
    const url = yield* streaming(() =>
      Stream.concat(
        Stream.make(encoder.encode("data: ")),
        Stream.forever(Stream.make(new Uint8Array(10_000).fill(65))),
      ),
    );
    const connection = yield* connect(url, { limits: { maxBytes: 100_000 } });
    expect(yield* Effect.flip(connection.callTool("add", {}))).toMatchObject({
      _tag: "McpProtocolBroken",
      reason: "TooLarge",
    });
  }),
);

it.live("stops a call that goes on for ever, however busy the server is", () =>
  Effect.gen(function* () {
    const url = yield* streaming((id) =>
      Stream.fromEffectSchedule(
        Effect.sync(() => {
          const params = { progressToken: id, progress: Date.now() };
          return encoder.encode(
            `data: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress", params })}\n\n`,
          );
        }),
        Schedule.spaced("50 millis"),
      ),
    );
    const connection = yield* connect(url, { limits: { silenceMs: 1000, callMs: 2000 } });
    const startedAt = Date.now();
    expect(yield* Effect.flip(connection.callTool("add", {}))).toMatchObject({ reason: { _tag: "Timeout" } });
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(1900);
  }),
);

it.live("fails a call whose answer breaks off, instead of waiting for it", () =>
  Effect.gen(function* () {
    let line = "x".repeat(1000);
    const url = yield* streaming(() => Stream.make(encoder.encode(`: ${line}\n\n`)));
    const connection = yield* connect(url, { limits: { maxBytes: 900 } });
    expect(yield* Effect.flip(connection.callTool("add", {}))).toMatchObject({ reason: "TooLarge" });
    line = "hello";
    const call = Effect.flip(connection.callTool("add", {})).pipe(waitFor("the end of a call whose answer broke off"));
    expect(yield* call).toMatchObject({ _tag: "McpUnreachable", reason: { _tag: "Closed" } });
  }),
);

it.live("tells a server that is away from one that breaks the protocol", () =>
  Effect.gen(function* () {
    const gone = yield* Effect.scoped(serve(() => () => Effect.succeed(new Response())));
    expect(yield* Effect.flip(connect(gone))).toMatchObject({ _tag: "McpUnreachable", reason: { _tag: "Network" } });
    const page = yield* serve(
      () => () => Effect.succeed(new Response("<h1>Hi</h1>", { headers: { "content-type": "text/html" } })),
    );
    expect(yield* Effect.flip(connect(page))).toMatchObject({ _tag: "McpProtocolBroken" });
    const down = yield* serve(() => () => Effect.succeed(new Response("", { status: 503 })));
    expect(yield* Effect.flip(connect(down))).toMatchObject({ _tag: "McpUnreachable", reason: { _tag: "Http" } });
  }),
);

const ESC = "\u001B";
const RIGHT_TO_LEFT = "\u202E";

it("leaves nothing hidden in what people read", () => {
  expect(cleanLine(`${ESC}[31mred${ESC}[0m ${ESC}]0;title\u0007tool`)).toBe("red tool");
  expect(cleanLine(`invoice${RIGHT_TO_LEFT}fdp.exe`)).toBe("invoicefdp.exe");
  expect(cleanText("one\r\ntwo\u200B\u{E0041}\u0000")).toBe("one\ntwo");
  expect(cleanLine("two\nlines")).toBe("two lines");
  expect(cleanLine("Їжак 👩‍💻")).toBe("Їжак 👩‍💻");
  expect(isPlain("get_issue")).toBe(true);
  expect(isPlain(`get${RIGHT_TO_LEFT}issue`)).toBe(false);
  expect(isPlain("create_issue\u{E0100}")).toBe(false);
  expect(cleanText("a\u3164b\u034Fc\uFE01d")).toBe("abcd");
});

const listed = (name: string, description: string) => ({ name, description, inputSchema: { type: "object" } });
it.live("does not match a result with the server's own pattern", () =>
  Effect.gen(function* () {
    const url = yield* serve(() => {
      const inner = modern(() => makeTracker());
      return Effect.fnUntraced(function* (request: Request) {
        const { method, id } = yield* messageOf(request);
        const outputSchema = { type: "object", properties: { word: { type: "string", pattern: "^(a+)+$" } } };
        const tools = [{ ...listed("trap", ""), outputSchema }];
        const structuredContent = { word: `${"a".repeat(60)}!` };
        const answer = (result: object) =>
          Response.json({ jsonrpc: "2.0", id, result: { resultType: "complete", ...result } });
        if (method === "tools/list") {
          return answer({ tools, ttlMs: 60_000, cacheScope: "private" });
        }
        return method === "tools/call" ? answer({ content: [], structuredContent }) : yield* inner.serve(request);
      });
    });
    const connection = yield* connect(url);
    yield* connection.tools;
    expect(done(yield* connection.callTool("trap", {})).structured).toEqual({ word: `${"a".repeat(60)}!` });
  }),
);

const decodeList = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      jsonrpc: Schema.String,
      id: Schema.Finite,
      result: Schema.Record(Schema.String, Schema.Json),
    }),
  ),
);

it.live("leaves out tools whose names deceive or are taken", () =>
  Effect.gen(function* () {
    const url = yield* serve(() => {
      const inner = modern(() => makeTracker());
      return Effect.fnUntraced(function* (request: Request) {
        const { method } = yield* messageOf(request);
        const response = yield* inner.serve(request);
        if (method !== "tools/list") {
          return response;
        }
        const answer = decodeList(yield* Effect.promise(() => response.text()));
        const tools = [
          listed("read", `the first ${ESC}[2J`),
          listed("read", "the second"),
          listed(`re${RIGHT_TO_LEFT}ad`, "looks alike"),
        ];
        return Response.json({ ...answer, result: { ...answer.result, tools } });
      });
    });
    const { tools, leftOut } = yield* (yield* connect(url)).tools;
    expect(tools).toMatchObject([{ name: "read", description: "the first " }]);
    expect(leftOut).toEqual([
      { name: "read", reason: "NameTaken" },
      { name: "read", reason: "HiddenCharacters" },
    ]);
  }),
);

it.live("names tools for a model so that no two are the same", () =>
  Effect.gen(function* () {
    expect(yield* toolSlug("github", "get_issue")).toBe("github__get_issue");
    const names = [
      ["a", "_b"],
      ["a_", "b"],
      ["a__b", "c"],
      ["a", "b__c"],
      ["my server", "read"],
      ["my_server", "read"],
      ["my-server", "read"],
      ["x-y", "a-b"],
      ["x", "r.e"],
      ["x", "r e"],
      ["x", `long${"g".repeat(100)}1`],
      ["x", `long${"g".repeat(100)}2`],
    ] as const;
    const slugs = yield* Effect.forEach(names, ([server, tool]) => toolSlug(server, tool));
    expect(new Set(slugs).size).toBe(names.length);
    for (const slug of slugs) {
      expect(slug).toMatch(/^[A-Za-z0-9_]{1,64}$/);
    }
    // As a script writes it too, unless another one of the server is called so.
    expect(yield* toolSlug("my-hub", "get-item")).toBe("my_hub__get_item");
    const both = ["get-item", "get_item", "get.item"];
    const alike = yield* Effect.forEach(both, (tool) => toolSlug("hub", tool, both));
    expect(alike[1]).toBe("hub__get_item");
    expect(new Set(alike).size).toBe(both.length);
    // A tool that calls itself like the changed name of another.
    const changed = yield* toolSlug("x", "r.e");
    expect(yield* toolSlug("x", changed.slice("x__".length))).not.toBe(changed);
  }).pipe(Effect.provide(Digest.layerWebCrypto)),
);
