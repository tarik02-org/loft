import { Models } from "@loft/plugin/server/Models";
import type { ServiceInUse } from "@loft/plugin/server/Models";
import * as JsonText from "@loft/utils/JsonText";
import { passing, stays, waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";

import { knowledgeStoreTest, makeKnowledgeRows } from "../src/server/KnowledgeStoreTest.ts";
import { ModelsDev } from "../src/server/ModelsDev.ts";
import { makeModelsDev } from "../src/server/ModelsDevLive.ts";
import snapshot from "../src/server/snapshot.json" with { type: "json" };

const SITE = "https://models.example";
const INDEX = "/experimental/v2.0/index.json";
const OPENAI = "/experimental/v2.0/providers/openai.json";
const MAKERS = "/models.json";

/** A gateway of a person, of which models.dev knows nothing. */
const GATEWAY: ServiceInUse = { baseUrl: "https://gateway.example", models: ["gpt-6-sol"] };
/** A service that models.dev has, and that is not in the snapshot. */
const UNREAD: ServiceInUse = { baseUrl: "https://agentrouter.org", models: [] };
const ROUTER = "/experimental/v2.0/providers/agentrouter.json";

/** A model as models.dev has it. */
const served = (id: string, input: number, more: object = {}) => ({
  id,
  type: "chat",
  name: id,
  modalities: { input: ["text"], output: ["text"] },
  capabilities: { tools: { supported: true }, reasoning: { supported: true, effort: ["low", "high"] } },
  limit: { context: 500_000 },
  cost: { text: { input: { price: input }, output: { price: 10 } } },
  api: { responses: { base_url: "https://api.openai.com/v1" } },
  ...more,
});
const serviceOf = (id: string, ...models: ReadonlyArray<object>) => ({
  id,
  models: Object.fromEntries(models.map((one, index) => [String(index), one])),
});

/** A stand-in of models.dev, a day after Loft was built, and servers that ask it over the same tables. */
const begun = Effect.gen(function* () {
  yield* TestClock.setTime(Date.parse(snapshot.taken) + 86_400_000);
  /** What it answers at a path, or a status. */
  const answers = new Map<string, object | string | number>();
  let asked: Array<string> = [];
  const inUse = { services: [GATEWAY] as ReadonlyArray<ServiceInUse> };
  const rows = makeKnowledgeRows();
  const http = HttpClient.make((request, url) =>
    Effect.sync(() => {
      asked.push(url.pathname);
      const answer = answers.get(url.pathname) ?? 404;
      const text = typeof answer === "string" ? answer : JsonText.of(answer);
      const etag = `"${text.length}"`;
      const response =
        typeof answer === "number"
          ? new Response(null, { status: answer })
          : request.headers["if-none-match"] === etag
            ? new Response(null, { status: 304 })
            : new Response(text, { headers: { etag } });
      return HttpClientResponse.fromWeb(request, response);
    }),
  );
  const start = (address = SITE) =>
    Layer.build(
      Layer.effect(ModelsDev, makeModelsDev()).pipe(
        Layer.provide([
          knowledgeStoreTest(rows),
          Layer.succeed(HttpClient.HttpClient, http),
          Layer.mock(Models, { services: Effect.sync(() => inUse.services) }),
          ConfigProvider.layer(ConfigProvider.fromUnknown({ LOFT_MODELS_DEV_URL: address })),
        ]),
      ),
    ).pipe(Effect.map((context) => Context.get(context, ModelsDev)));

  return {
    answers,
    inUse,
    rows,
    start,
    /** Since somebody asked for it the last time. */
    askedSince: Effect.sync(() => {
      const all = asked;
      asked = [];
      return all.toSorted();
    }),
    /** What it has, in one version. */
    publish: (hash: string, ...models: ReadonlyArray<object>) => {
      answers.set(INDEX, { providers: { openai: { hash }, agentrouter: { hash }, groq: { hash: "unread" } } });
      answers.set(MAKERS, {
        "openai/gpt-6-sol": {
          id: "openai/gpt-6-sol",
          name: "GPT-6 Sol",
          tool_call: true,
          reasoning: true,
          modalities: { input: ["text"], output: ["text"] },
          limit: { context: 1_050_000, input: 922_000, output: 128_000 },
        },
      });
      answers.set(OPENAI, serviceOf("openai", ...models));
    },
  };
});

const sol = ({ catalog }: ModelsDev["Service"]) => catalog.find(GATEWAY.baseUrl, "gpt-6-sol");
const inputOf = (models: ModelsDev["Service"]) => sol(models).find(({ price }) => price !== null)?.price?.input;
/** Once it was asked, or could not be, as a new look says: time goes on until then. */
const looked = Effect.fnUntraced(function* (models: ModelsDev["Service"]) {
  const before = yield* models.freshness;
  return yield* models.freshness.pipe(
    passing("1 hour"),
    waitUntil(
      "models.dev to be read, or a problem",
      ({ problem, refreshedAt }) => refreshedAt !== before.refreshedAt || problem !== before.problem,
    ),
  );
});
/** Waits for what is to come within the hour, and not only with the next day. */
const soon =
  <A>(what: string, isSo: (found: A) => boolean) =>
  <E, R>(look: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const before = yield* Clock.currentTimeMillis;
      const found = yield* look.pipe(passing("5 minutes"), waitUntil(what, isSo));
      expect((yield* Clock.currentTimeMillis) - before).toBeLessThan(3_600_000);
      return found;
    });
const askedStill = <A>(all: Effect.Effect<ReadonlyArray<A>>) =>
  all.pipe(
    passing("1 hour"),
    stays((now) => now.length === 0),
  );

it.effect("knows models without asking anybody, as it came with Loft", () =>
  Effect.gen(function* () {
    const { inUse, askedSince, start } = yield* begun;
    inUse.services = [];
    const models = yield* start();
    // https://developers.openai.com/api/docs/models/gpt-6-sol
    expect(sol(models)[0]).toMatchObject({
      made: "openai/gpt-6-sol",
      window: 1_050_000,
      longestInput: 922_000,
      longestAnswer: 128_000,
      price: { input: 2, output: 10, tiers: [{ above: 272_000, input: 4, output: 15 }] },
    });
    // Nobody is asked where nobody has set up a provider.
    expect(yield* askedStill(askedSince)).toEqual([]);
    expect(yield* models.freshness).toMatchObject({ refreshedAt: null, services: null, host: "models.example" });
  }),
);

it.effect("asks once a day for what changed, of the makers of what is offered alone", () =>
  Effect.gen(function* () {
    const { askedSince, publish, start } = yield* begun;
    publish("first", served("gpt-6-sol", 3));
    const models = yield* start();
    const first = yield* models.freshness.pipe(waitUntil("it to be read", ({ refreshedAt }) => refreshedAt !== null));
    expect(first).toMatchObject({ problem: null, services: ["openai"] });
    expect(yield* askedSince).toEqual([INDEX, OPENAI, MAKERS]);
    expect(sol(models)[0]).toMatchObject({ window: 500_000, price: { input: 3, tiers: [] } });

    // Nothing is new: only that is asked, and not before the day is over.
    const next = yield* looked(models);
    expect(Date.parse(next.refreshedAt ?? "") - Date.parse(first.refreshedAt ?? "")).toBeGreaterThanOrEqual(86_400_000);
    expect(yield* askedSince).toEqual([INDEX, MAKERS]);
    expect(inputOf(models)).toBe(3);

    publish("second", served("gpt-6-sol", 4));
    yield* looked(models);
    expect(inputOf(models)).toBe(4);
  }),
);

it.effect("keeps what it had when nobody answers, or nonsense comes, and takes no absurd value", () =>
  Effect.gen(function* () {
    const { answers, publish, start } = yield* begun;
    publish("first", served("gpt-6-sol", 3));
    const models = yield* start();
    yield* models.freshness.pipe(waitUntil("it to be read", ({ refreshedAt }) => refreshedAt !== null));

    answers.set(INDEX, 503);
    expect((yield* looked(models)).problem).toBe(`${INDEX}: it answered 503`);
    answers.set(INDEX, "<!doctype html><title>Welcome</title>");
    expect((yield* looked(models)).problem).toBe(`${INDEX}: what it answered makes no sense`);
    publish("second");
    answers.set(OPENAI, serviceOf("openai", { id: "gpt-6-sol", costs: "a lot" }));
    expect((yield* looked(models)).problem).toContain("openai.json");
    answers.set(INDEX, 503);
    yield* looked(models);
    publish("second");
    answers.set(OPENAI, serviceOf("groq", served("gpt-6-sol", 8)));
    expect((yield* looked(models)).problem).toContain("openai.json");
    expect(sol(models)[0]).toMatchObject({ window: 500_000, price: { input: 3 } });

    // Of the rest its maker says something.
    publish("third", served("gpt-6-sol", -5, { limit: { context: 0 } }), served("gpt-6-luna", 1));
    expect((yield* looked(models)).problem).toBeNull();
    expect(sol(models)).toMatchObject([
      { window: null, price: null },
      { window: 1_050_000, price: null },
    ]);
  }),
);

it.effect("asks nobody by itself when it is turned off, and never where the server's owner forbids it", () =>
  Effect.gen(function* () {
    const { askedSince, publish, rows, start } = yield* begun;
    publish("first", served("gpt-6-sol", 3));
    rows.refreshing = { ...rows.refreshing, isOn: false };
    const models = yield* start();
    expect(yield* askedStill(askedSince)).toEqual([]);
    yield* models.refresh;
    expect(yield* askedSince).toContain(OPENAI);
    yield* models.turn(true);
    const forbidden = yield* begun;
    const quiet = yield* forbidden.start("off");
    yield* quiet.refresh;
    expect(yield* askedStill(forbidden.askedSince)).toEqual([]);
    expect(yield* quiet.freshness).toMatchObject({ isOn: true, host: null, refreshedAt: null, problem: null });
  }),
);

it.effect("asks again in an hour after an answer that the database refuses", () =>
  Effect.gen(function* () {
    const { askedSince, publish, start } = yield* begun;
    publish("a", served("gpt-6-sol\u0000", 5));
    const models = yield* start();
    yield* askedSince.pipe(waitUntil("the answer that is refused", (all) => all.includes(OPENAI)));
    publish("b", served("gpt-6-sol", 7));
    yield* TestClock.adjust("50 minutes");
    expect(yield* askedSince).toEqual([]);
    yield* looked(models);
    expect(inputOf(models)).toBe(7);
  }),
);

it.effect("asks soon for a service that somebody sets up, and once if that alone cannot be read", () =>
  Effect.gen(function* () {
    const { answers, askedSince, inUse, publish, start } = yield* begun;
    publish("first", served("gpt-6-sol", 3));
    const models = yield* start();
    yield* models.freshness.pipe(waitUntil("it to be read", ({ refreshedAt }) => refreshedAt !== null));
    yield* askedSince;
    inUse.services = [UNREAD, GATEWAY];
    publish("second", served("gpt-6-sol", 4));
    yield* askedSince.pipe(soon("the service to be asked for", (all) => all.includes(ROUTER)));
    const broken = yield* models.freshness;
    yield* TestClock.adjust("50 minutes");
    expect(broken.problem).toBe(`${ROUTER}: it answered 404`);
    expect(inputOf(models)).toBe(4);
    expect(yield* askedSince).toEqual([]);

    answers.set(ROUTER, serviceOf("agentrouter", served("gpt-6-sol", 9)));
    expect((yield* looked(models)).problem).toBeNull();
    expect(models.catalog.find(UNREAD.baseUrl, "gpt-6-sol")[0]).toMatchObject({
      isOfService: true,
      price: { input: 9 },
    });
  }),
);

it.effect("has what another server has read, and what was kept, but not what is older than what came with it", () =>
  Effect.gen(function* () {
    const { askedSince, publish, rows, start } = yield* begun;
    publish("first", served("gpt-6-sol", 3));
    const [one, other] = [yield* start(), yield* start()];
    yield* one.freshness.pipe(waitUntil("it to be read", ({ refreshedAt }) => refreshedAt !== null));
    yield* Effect.sync(() => inputOf(other)).pipe(soon("the other one to know it", (input) => input === 3));
    yield* askedSince;
    expect(inputOf(yield* start())).toBe(3);
    expect(yield* askedSince).toEqual([]);

    const kept = [...rows.documents];
    for (const [name, row] of kept) {
      rows.documents.set(name, { ...row, at: Date.parse(snapshot.taken) - 1 });
    }
    expect(inputOf(yield* start())).toBe(2);
    // Of another version of Loft, which had another form for it.
    for (const [name, row] of kept) {
      rows.documents.set(name, { ...row, data: { models: "all" } });
    }
    expect(inputOf(yield* start())).toBe(2);
  }),
);
