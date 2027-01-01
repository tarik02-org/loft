import { waitFor } from "@loft/domain/testing/waiting";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import { describe, expect, it } from "@effect/vitest";

import type { McpHeaders } from "../src/McpAuthorization.ts";
import type { McpProgress } from "../src/McpConnection.ts";
import { PIXEL, connect, done, makeProbe, makeTracker } from "../src/testing/harness.ts";
import { legacy, modern, noticing, serve } from "../src/testing/servers.ts";

const eras = [
  { version: "2026-07-28", start: (makeServer: Parameters<typeof modern>[0]) => serve(() => modern(makeServer).serve) },
  { version: "2025-11-25", start: (makeServer: Parameters<typeof modern>[0]) => serve(() => legacy(makeServer).serve) },
];

describe.each(eras)("a server of $version", ({ version, start }) => {
  it.live("says who it is and what it can do", () =>
    Effect.gen(function* () {
      const connection = yield* connect(yield* start(() => makeTracker()));
      expect(connection.server).toEqual({
        name: "Issue Tracker",
        version: "1.2.3",
        instructions: "Look before you write.",
        protocolVersion: version,
        capabilities: ["prompts", "resources", "tools"],
      });
      const { tools } = yield* connection.tools;
      const add = tools.find(({ name }) => name === "add");
      expect(add).toMatchObject({
        title: "Add numbers",
        description: "Adds two numbers.",
        inputSchema: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } } },
        outputSchema: { type: "object", properties: { sum: { type: "number" } } },
        hints: { isReadOnly: true, isDestructive: false, isIdempotent: false, isOpenWorld: true },
      });
    }),
  );

  it.live("runs tools, and gives text, images, files and values", () =>
    Effect.gen(function* () {
      const connection = yield* connect(yield* start(() => makeTracker()));
      expect(done(yield* connection.callTool("add", { a: 2, b: 3 }))).toEqual({
        content: [{ _tag: "Text", text: "5" }],
        structured: { sum: 5 },
        isError: false,
      });
      expect(done(yield* connection.callTool("draw", {})).content).toEqual([
        { _tag: "Image", bytes: PIXEL, mimeType: "image/png" },
        { _tag: "File", uri: "file:///a.bin", mimeType: "application/zip", data: PIXEL },
        { _tag: "File", uri: "file:///a.txt", mimeType: null, data: "hello" },
        { _tag: "Link", uri: "note://1", name: "note", mimeType: null },
      ]);
      expect(done(yield* connection.callTool("fail", {}))).toMatchObject({ isError: true });
      expect(yield* Effect.flip(connection.callTool("missing", {}))).toMatchObject({ _tag: "McpRefused" });
    }),
  );

  it.live("tells of a call's progress", () =>
    Effect.gen(function* () {
      const connection = yield* connect(yield* start(() => makeTracker()));
      const seen = yield* Ref.make<ReadonlyArray<McpProgress>>([]);
      yield* connection.callTool(
        "count",
        {},
        {
          onProgress: (progress) => Ref.update(seen, (before) => [...before, progress]),
        },
      );
      expect((yield* Ref.get(seen)).at(-1)).toEqual({ progress: 3, total: 3, message: "counting" });
    }),
  );

  it.live("cancels a call on the server when it is interrupted", () =>
    Effect.gen(function* () {
      const probe = makeProbe();
      const connection = yield* connect(yield* start(() => makeTracker(probe)));
      const call = yield* Effect.forkChild(connection.callTool("hang", {}));
      yield* Deferred.await(probe.isStarted);
      yield* Fiber.interrupt(call);
      yield* Deferred.await(probe.isCancelled).pipe(waitFor("the server to hear of the end"));
      expect(Deferred.isDoneUnsafe(probe.isCancelled)).toBe(true);
    }),
  );

  it.live("gives up on a call that says nothing for too long", () =>
    Effect.gen(function* () {
      const connection = yield* connect(yield* start(() => makeTracker()), { limits: { silenceMs: 200 } });
      expect(yield* Effect.flip(connection.callTool("hang", {}))).toMatchObject({
        _tag: "McpUnreachable",
        reason: { _tag: "Timeout" },
      });
    }),
  );

  it.live("asks for headers for each request", () =>
    Effect.gen(function* () {
      const seen: Array<string | null> = [];
      const inner = version === "2026-07-28" ? modern(() => makeTracker()) : legacy(() => makeTracker());
      const url = yield* serve(() => (request) => {
        seen.push(request.headers.get("x-key"));
        return inner.serve(request);
      });
      let asked = 0;
      const headers = Effect.sync((): McpHeaders => {
        asked += 1;
        return { "x-key": `key ${asked}` };
      });
      const connection = yield* connect(url, { authorization: { headers } });
      yield* connection.callTool("add", { a: 1, b: 1 });
      expect(seen.length).toBeGreaterThan(1);
      expect(new Set(seen).size).toBe(seen.length);
      expect(seen).not.toContain(null);
    }),
  );
});

it.live("hears of changed tools from both kinds of servers", () =>
  Effect.gen(function* () {
    const now = modern(() => makeTracker());
    const before = legacy(() => makeTracker());
    const changesOf = Effect.fnUntraced(function* (url: string) {
      const connection = yield* connect(url);
      return yield* Effect.forkChild(Stream.runCollect(Stream.take(connection.changes, 1)));
    });
    const [newer, older] = [noticing(now.serve), noticing(before.serve)];
    const fromNew = yield* changesOf(yield* serve(() => newer.handler));
    const fromOld = yield* changesOf(yield* serve(() => older.handler));
    yield* Effect.all([newer.isHeard, older.isHeard]);
    now.handler.notify.toolsChanged();
    for (const { server } of before.sessions.values()) {
      server.sendToolListChanged();
    }
    expect(yield* Fiber.join(fromNew).pipe(waitFor("news from the newer server"))).toEqual(["Tools"]);
    expect(yield* Fiber.join(fromOld).pipe(waitFor("news from the older server"))).toEqual(["Tools"]);
  }),
);

it.live("keeps the list for as long as the server says, unless it changes", () =>
  Effect.gen(function* () {
    const probe = makeProbe();
    const server = modern(() => makeTracker(probe, { ttlMs: 60_000 }));
    const { handler, isHeard } = noticing(server.serve);
    const connection = yield* connect(yield* serve(() => handler));
    yield* connection.tools;
    yield* connection.tools;
    expect(probe.listings).toBe(1);
    const change = yield* Effect.forkChild(Stream.runHead(connection.changes));
    yield* isHeard;
    server.handler.notify.toolsChanged();
    yield* Fiber.join(change).pipe(waitFor("news of the tools"));
    yield* connection.tools;
    expect(probe.listings).toBe(2);

    const forgetful = makeProbe();
    const other = yield* connect(yield* serve(() => modern(() => makeTracker(forgetful)).serve));
    yield* other.tools;
    yield* other.tools;
    expect(forgetful.listings).toBe(2);
  }),
);

it.live("asks for the lists anew when it could not hear of changes for a while", () =>
  Effect.gen(function* () {
    const probe = makeProbe();
    const start = () => modern(() => makeTracker(probe, { ttlMs: 60_000 }));
    let server = start();
    const { handler, isHeard } = noticing((request) => server.serve(request));
    const connection = yield* connect(yield* serve(() => handler));
    yield* connection.tools;
    const change = yield* Effect.forkChild(Stream.runHead(connection.changes));
    yield* isHeard;
    const before = server;
    server = start();
    yield* Effect.promise(() => before.handler.close());
    expect(yield* Fiber.join(change).pipe(waitFor("news after the connection was lost"))).toMatchObject({
      value: "Tools",
    });
    yield* connection.tools;
    expect(probe.listings).toBe(2);
  }),
);

it.live("ends the session of an older server with the scope", () =>
  Effect.gen(function* () {
    const server = legacy(() => makeTracker());
    const url = yield* serve(() => server.serve);
    yield* Effect.scoped(
      Effect.andThen(
        connect(url),
        Effect.sync(() => expect(server.sessions.size).toBe(1)),
      ),
    );
    expect(server.sessions.size).toBe(0);
  }),
);
