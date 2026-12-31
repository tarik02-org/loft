import { EnvironmentUnavailable } from "@loft/domain/Environment";
import type { HarnessHome } from "@loft/plugin/server/HarnessHome";
import { BOAT } from "@loft/plugin/testing/environmentHere";
import * as JsonText from "@loft/utils/JsonText";
import { serveHere } from "@loft/utils/testing/serveHere";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { isAway, isGone, isStrange, makeApi } from "../src/server/api.ts";
import type { HostServers } from "../src/server/HostServers.ts";
import { KIND, makeProgram } from "../src/server/openCode.ts";
import { VERSION } from "../src/server/builds.ts";

/** A stand-in for OpenCode's server: what it answers at a path, or a status, and what it was asked. */
const begun = Effect.gen(function* () {
  const answers = new Map<string, unknown>();
  const asked: Array<string> = [];
  const url = yield* serveHere(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const { pathname, searchParams } = new URL(request.url, "http://here");
      const path = pathname.replace("/api", "");
      asked.push(`${request.method} ${path}${searchParams.has("cursor") ? ` ${searchParams.get("cursor")}` : ""}`);
      if (request.headers["authorization"] !== `Basic ${btoa("opencode:ours")}`) {
        return HttpServerResponse.empty({ status: 401 });
      }
      const answer = answers.get(`${path}${searchParams.get("cursor") ?? ""}`) ?? 404;
      return typeof answer === "number"
        ? HttpServerResponse.text("It is gone", { status: answer })
        : typeof answer === "string"
          ? HttpServerResponse.text(answer, { contentType: "text/event-stream" })
          : HttpServerResponse.text(JsonText.of(answer), { contentType: "application/json" });
    }),
  );
  const http = yield* HttpClient.HttpClient;
  const port = Number(new URL(url).port);
  return { answers, asked, api: makeApi(http, port, "ours"), stranger: makeApi(http, port, "another") };
}).pipe(Effect.provide(FetchHttpClient.layer));

const ids = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => ({ type: "user", id: `m${from - index}` }));

it.live("reads what came after a message, page by page, the first one first", () =>
  Effect.gen(function* () {
    const { answers, api, asked } = yield* begun;
    // The newest one comes first there.
    answers.set("/session/s/message", { data: ids(50, 40), cursor: { next: "more" } });
    answers.set("/session/s/messagemore", { data: ids(10, 10), cursor: { next: null } });
    const all = yield* api.messagesSince("s", undefined);
    expect([all.length, all[0]?.id, all.at(-1)?.id]).toEqual([50, "m1", "m50"]);
    asked.length = 0;
    expect((yield* api.messagesSince("s", "m47")).map(({ id }) => id)).toEqual(["m48", "m49", "m50"]);
    expect(asked).toEqual(["GET /session/s/message"]);
    expect((yield* api.messagesSince("s", "m9")).map(({ id }) => id).slice(0, 2)).toEqual(["m10", "m11"]);
  }),
);

it.live("tells a server that is away from one that refuses, and from another one's", () =>
  Effect.gen(function* () {
    const { answers, api, stranger } = yield* begun;
    answers.set("/session/s/interrupt", 503);
    answers.set("/session/active", { data: "all" });
    const gone = yield* Effect.flip(api.messagesSince("s", undefined));
    const stops = yield* Effect.flip(api.interrupt("s"));
    const strange = yield* Effect.flip(stranger.greet);
    const nonsense = yield* Effect.flip(api.active);
    const kinds = [gone, stops, strange, nonsense].map((error) => [isGone(error), isAway(error), isStrange(error)]);
    expect(kinds).toEqual([
      [true, false, false],
      [false, true, false],
      [false, false, true],
      [false, true, false],
    ]);
    expect(String(gone.cause)).toContain("It answered 404: It is gone");
  }),
);

it.live("knows whether a folder has its tools, which it does not as long as they are only on their way", () =>
  Effect.gen(function* () {
    const { answers, api } = yield* begun;
    const has = (...all: ReadonlyArray<readonly [name: string, status: string]>) => {
      answers.set("/mcp", { data: all.map(([name, status]) => ({ name, status: { status } })) });
      return api.hasToolsOf("/work/s", "loft");
    };
    expect(yield* has()).toBe(false);
    expect(yield* has(["other", "connected"], ["loft", "pending"])).toBe(false);
    expect(yield* has(["loft", "failed"])).toBe(false);
    expect(yield* has(["loft", "connected"])).toBe(true);
  }),
);

it.live("hears what happens, and passes over what it does not know", () =>
  Effect.gen(function* () {
    const { answers, api } = yield* begun;
    const events = [
      { type: "session.text.delta", data: { sessionID: "s", delta: "Hel" } },
      { type: 7 },
      { type: "server.heartbeat" },
    ];
    answers.set("/event", `${events.map((event) => `data: ${JsonText.of(event)}\n\n`).join("")}data: nonsense\n\n`);
    expect(yield* Stream.runCollect(api.events)).toEqual([events[0], events[2]]);
  }),
);

const model = (providerID: string, id: string, more: object = {}) => ({
  id,
  providerID,
  name: id.toUpperCase(),
  ...more,
});
/** What Loft says of an account, where the program itself answers so. */
const looked = Effect.fnUntraced(function* (
  { api }: Effect.Success<typeof begun>,
  printed: { readonly text?: string; readonly troubles?: string; readonly exitCode?: number } = {},
) {
  const program = makeProgram({
    home: {
      whereabouts: () => Effect.succeed({ _tag: "There", found: { folder: "/account", program: "/account/opencode" } }),
      printed: () => Effect.succeed({ text: VERSION, troubles: "", exitCode: 0, ...printed }),
      programOf: ({ program: own }: { readonly program: string | null }) => own ?? "/account/opencode",
    } as unknown as HarnessHome,
    servers: { of: () => Effect.succeed({ api }) } as unknown as HostServers,
  });
  return yield* program.look({ environment: BOAT, folder: "~/account", program: null });
});

/** All services that there are, and to which of them somebody has signed in. */
const services = (...own: ReadonlyArray<string>) => ({
  data: ["anthropic", "opencode", "router"].map((id) => ({
    id,
    name: `Of ${id}`,
    connections: own.includes(id) ? [{ type: "oauth" }] : [],
  })),
});
it.live("has the models that can call tools, and those of its maker only once somebody has signed in there", () =>
  Effect.gen(function* () {
    const here = yield* begun;
    const variants = [{ id: "low" }, { id: "high" }, { id: "thinking" }];
    here.answers.set("/model", {
      data: [
        model("anthropic", "opus", { variants }),
        model("router", "opus-5", { canonical: "anthropic/claude-opus-5" }),
        model("anthropic", "old", { enabled: false }),
        model("anthropic", "deaf", { capabilities: { tools: false } }),
        model("opencode", "free"),
      ],
    });
    here.answers.set("/integration", services("anthropic"));
    const { models = [], state } = yield* looked(here);
    here.answers.set("/integration", services("anthropic", "opencode"));
    const more = yield* looked(here);
    expect(state).toEqual({ _tag: "Ready", version: VERSION, plan: "Of anthropic", until: null });
    expect(models).toEqual([
      { id: "anthropic/opus", name: "OPUS", made: "anthropic/opus", efforts: ["low", "high"] },
      { id: "router/opus-5", name: "OPUS-5", made: "anthropic/claude-opus-5", efforts: null },
    ]);
    expect(more.state).toMatchObject({ plan: "Of anthropic, Of opencode" });
    expect(more.models?.map(({ id }) => id)).toContain("opencode/free");
  }),
);

it.live("says why an account cannot be used", () =>
  Effect.gen(function* () {
    const here = yield* begun;
    const state = (printed?: Parameters<typeof looked>[1]) => Effect.map(looked(here, printed), (look) => look.state);
    expect(yield* state()).toEqual({ _tag: "Failed", detail: "It does not answer as it should." });
    expect(yield* state({ text: "1.0.3" })).toEqual({ _tag: "TooOld", version: "1.0.3", least: VERSION });
    expect(yield* state({ text: "", troubles: "No such library" })).toEqual({
      _tag: "Failed",
      detail: "No such library",
    });
    expect(yield* state({ text: "", exitCode: 126 })).toEqual({ _tag: "Failed", detail: "It ended with 126." });
    // Those that everybody has are no sign-in.
    here.answers.set("/model", { data: [model("opencode", "free")] });
    here.answers.set("/integration", { data: [] });
    expect(yield* state()).toEqual({ _tag: "SignedOut", version: VERSION });
  }),
);

it("comes with what a person types to sign in", () => {
  const { id, signIn } = makeProgram({
    home: { programOf: ({ program }: { readonly program: string }) => program } as unknown as HarnessHome,
    servers: {
      of: () => Effect.fail(new EnvironmentUnavailable({ environment: "", reason: "Unreachable", detail: "" })),
    } as unknown as HostServers,
  });
  expect(id).toBe(KIND);
  expect(signIn({ folder: "~/account", program: "opencode" })).toMatchObject({
    program: "opencode",
    args: "auth login --standalone",
    env: { HOME: "~/account/home", XDG_CONFIG_HOME: "~/account/config", XDG_DATA_HOME: "~/account/data" },
  });
});
