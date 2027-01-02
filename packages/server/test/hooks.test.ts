import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { PluginId } from "@loft/domain/Plugin";
import { makeUnderway } from "@loft/plugin/host/underway";
import { expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as TestClock from "effect/testing/TestClock";

import { makeHooks } from "../src/plugins/hooks.ts";
import { installedPlugins } from "./support/installed.ts";
import { OPEN_HOOKS } from "../src/site/openRoutes.ts";
import { BELLS, makeBells, SECRET, signatureOf } from "./support/kits/bells.ts";
import { utf8 } from "./support/plain.ts";

const NOWHERE = "0a1b2c3d-0000-4000-8000-000000000009";
const BODY = JSON.stringify({ tide: "high" });
const PLUGIN = PluginId.make("bells");

interface Sent {
  readonly headers?: Record<string, string>;
  readonly query?: string;
  readonly name?: string;
  readonly body?: string | ReadableStream<Uint8Array>;
}

/** The bells, with the name `bell` open for them. `close` is the end of the plugin. */
const makeBellsHere = Effect.gen(function* () {
  const bells = makeBells();
  const hooks = yield* makeHooks(new Map([["bell", PLUGIN]]));
  const underway = yield* makeUnderway();
  underway.begin(PLUGIN);
  const { counted } = underway.of(PLUGIN);
  const running = yield* Scope.make();
  yield* Scope.provide(hooks.take(PLUGIN, bells.hook, counted), running);
  const ring = Effect.fnUntraced(function* (
    key: string,
    { headers = {}, query = "", name = "bell", body = BODY }: Sent = {},
  ) {
    const request = new Request(`http://loft.example/api/hooks/${name}/${key}${query}`, {
      method: "POST",
      headers,
      body,
      ...(typeof body === "string" ? {} : { duplex: "half" }),
    });
    const response = yield* hooks
      .answer(name, key)
      .pipe(
        Effect.provideService(HttpServerRequest.HttpServerRequest, HttpServerRequest.fromWeb(request)),
        Effect.provideService(
          HttpServerRequest.ParsedSearchParams,
          Object.fromEntries(new URL(request.url).searchParams),
        ),
      );
    const answer = HttpServerResponse.toWeb(response);
    return { status: answer.status, text: yield* Effect.promise(() => answer.text()) };
  }, Effect.scoped);
  return { ...bells, hooks, counted, ring, close: Scope.close(running, Exit.void) };
}).pipe(Effect.provide(NodeCrypto.layer));

/** A body that has begun, and goes on once it is let. */
const slow = () => {
  let sending: ReadableStreamDefaultController<Uint8Array> | undefined;
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => {
      sending = controller;
      controller.enqueue(utf8("{"));
    },
  });
  const end = () => {
    sending?.enqueue(utf8("}"));
    sending?.close();
  };
  return { body, end };
};

it.effect("lets in whoever shows what the address says, and hands the plugin what came as it came", () =>
  Effect.gen(function* () {
    const { ring, rung } = yield* makeBellsHere;
    const answers = [
      yield* ring(BELLS.open.key, { headers: { "X-Tide": "high" }, query: "?moon=full" }),
      yield* ring(BELLS.signed.key, { headers: { "x-bell-signature": yield* signatureOf(BODY) } }),
      yield* ring(BELLS.token.key, { headers: { "x-bell-token": SECRET } }),
    ];
    expect(answers).toEqual([1, 2, 3].map((n) => ({ status: 202, text: `{"ring":${n}}` })));
    expect(rung.map(({ bell }) => bell)).toEqual(["open", "signed", "token"]);
    expect(rung[0]).toMatchObject({ query: { moon: "full" }, headers: { "x-tide": "high" } });
    expect(new TextDecoder().decode(rung[0]?.body)).toBe(BODY);
  }),
);

it.effect("turns away whoever does not, and the plugin does not hear what they said", () =>
  Effect.gen(function* () {
    const { ring, rung } = yield* makeBellsHere;
    const right = yield* signatureOf(BODY);
    const signed = [
      undefined,
      yield* signatureOf(JSON.stringify({ tide: "low" })),
      yield* signatureOf(BODY, "another secret"),
      right.slice("sha256=".length),
      "sha256=",
      "sha256=zz",
    ].map((said) => ring(BELLS.signed.key, { headers: said === undefined ? {} : { "x-bell-signature": said } }));
    const others = [
      ring(BELLS.token.key, { headers: { "x-bell-token": `${SECRET}!` } }),
      // One that does not open lets nobody in, and an empty one is no secret.
      ring(BELLS.closed.key, { headers: { "x-bell-signature": right } }),
      ring(BELLS.empty.key, { headers: { "x-bell-token": "" } }),
      ring(BELLS.empty.key),
    ];
    const answers = yield* Effect.all([...signed, ...others]);
    expect(answers).toEqual(answers.map(() => ({ status: 401, text: "" })));
    expect(rung).toEqual([]);
  }),
);

it.effect("says the same of all that is not there, and asks the plugin only about what may be a key", () =>
  Effect.gen(function* () {
    const { ring, looked } = yield* makeBellsHere;
    const answers = [
      yield* ring(NOWHERE),
      yield* ring("noon"),
      // An address has one spelling, and so its places once.
      yield* ring(BELLS.open.key.toUpperCase()),
      yield* ring(BELLS.open.key, { name: "other" }),
      yield* ring(NOWHERE, { body: "x".repeat(100_000) }),
      // It is not read to its end, or a stranger could hold it.
      yield* ring(NOWHERE, { body: slow().body }),
    ];
    expect(answers).toEqual(answers.map(() => ({ status: 404, text: "" })));
    expect(looked).toEqual([NOWHERE, NOWHERE, NOWHERE]);
  }),
);

it.effect("has a few words for what a plugin says, and reads no more than it wants", () =>
  Effect.gen(function* () {
    const { ring, rung } = yield* makeBellsHere;
    const said = yield* Effect.forEach(["ignored", "unreadable", "many"], (answer) =>
      ring(BELLS.open.key, { query: `?answer=${answer}` }),
    );
    const before = rung.length;
    const sizes = [
      yield* ring(BELLS.open.key, { body: "x".repeat(1001) }),
      yield* ring(BELLS.open.key, { body: "x".repeat(1000) }),
    ];
    expect(said.map(({ status }) => status)).toEqual([204, 400, 429]);
    expect(sizes.map(({ status }) => status)).toEqual([413, 202]);
    expect(rung).toHaveLength(before + 1);
  }),
);

it.effect("reads eight at once at one address, and lets go of who does not go on", () =>
  Effect.gen(function* () {
    const { ring } = yield* makeBellsHere;
    const begin = Effect.fnUntraced(function* (key: string) {
      const { body, end } = slow();
      return { end, answer: yield* Effect.forkChild(ring(key, { body }), { startImmediately: true }) };
    });
    const [first, ...others] = yield* Effect.all(Array.from({ length: 8 }, () => begin(BELLS.busy.key)));
    const [full, beside] = [yield* ring(BELLS.busy.key), yield* ring(BELLS.open.key)];
    first?.end();
    const done = first && (yield* Fiber.join(first.answer));
    const again = yield* ring(BELLS.busy.key);
    yield* TestClock.adjust("10 seconds");
    const late = yield* Effect.forEach(others, ({ answer }) => Fiber.join(answer));
    expect([full, beside, done, again].map((one) => one?.status)).toEqual([429, 202, 202, 202]);
    expect(late.map(({ status }) => status)).toEqual(others.map(() => 408));
  }),
);

it.effect("reads thirty-two at once at all addresses together", () =>
  Effect.gen(function* () {
    const { ring } = yield* makeBellsHere;
    for (const { key } of [BELLS.busy, BELLS.open, BELLS.signed, BELLS.token]) {
      for (const { body } of Array.from({ length: 8 }, slow)) {
        yield* Effect.forkChild(ring(key, { body }), { startImmediately: true });
      }
    }
    const full = yield* ring(BELLS.closed.key);
    yield* TestClock.adjust("10 seconds");
    expect([full.status, (yield* ring(BELLS.closed.key)).status]).toEqual([429, 401]);
  }),
);

it.effect("tells the plugin how many were turned away at an address, not each by itself", () =>
  Effect.gen(function* () {
    const { ring, refused, close } = yield* makeBellsHere;
    const wrong = ring(BELLS.token.key, { headers: { "x-bell-token": "old secret" } });
    yield* wrong;
    yield* TestClock.adjust("4 seconds");
    yield* Effect.all([wrong, wrong, ring(NOWHERE)]);
    const early = [...refused];
    yield* TestClock.adjust("1 second");
    const told = [...refused];
    yield* wrong;
    yield* close;
    expect(early).toEqual([]);
    // Nobody has to look for strangers who only guess.
    expect(told).toEqual([{ bell: "token", unproven: 3, tooMany: 0, at: 4000 }]);
    // Of what came after that it hears at the latest as it stops.
    expect(refused.slice(1)).toEqual([{ bell: "token", unproven: 1, tooMany: 0, at: 5000 }]);
  }),
);

it.effect("opens no name that the list of open routes does not have for the plugin, and none once that is off", () =>
  Effect.gen(function* () {
    const { hooks, hook, counted, ring, close } = yield* makeBellsHere;
    const taken = [
      yield* Effect.exit(hooks.take(PLUGIN, { ...hook, name: "gong" }, counted)),
      yield* Effect.exit(hooks.take(PluginId.make("another"), hook, counted)),
    ].map((exit) => (Exit.isFailure(exit) ? Cause.pretty(exit.cause) : ""));
    const answers = [yield* ring(BELLS.open.key, { name: "gong" }), yield* ring(BELLS.open.key)];
    yield* close;
    expect(taken).toEqual([
      expect.stringContaining("The list of open routes has no address gong for bells"),
      expect.stringContaining("The list of open routes has no address bell for another"),
    ]);
    expect(answers.map(({ status }) => status)).toEqual([404, 202]);
    expect(yield* ring(BELLS.open.key)).toEqual(yield* ring(NOWHERE));
    expect(yield* hooks.list).toEqual([]);
  }),
);

it("lists only plugins that come with Loft", () => {
  const known = new Set<string>(installedPlugins.map(({ id }) => id));
  expect([...OPEN_HOOKS].filter(([, id]) => !known.has(id))).toEqual([]);
});
