// @module-tag database
import { ModelId } from "@loft/domain/Model";
import { waitUntil } from "@loft/domain/testing/waiting";
import { ProviderName } from "@loft/domain/Provider";
import type { UsageByModel } from "@loft/domain/Engine";
import * as JsonText from "@loft/utils/JsonText";
import { serveHere } from "@loft/utils/testing/serveHere";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { expect, layer } from "@effect/vitest";

import { Providers } from "../src/providers/Providers.ts";
import { Usages } from "../src/usage/Usages.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { KEY, serveModelApis } from "./support/fakes/modelApis.ts";
import { startWith } from "./support/kits/modelKit.ts";

/** What the stand-in of models.dev has: a model that costs more in a long conversation. */
const DEAR = {
  id: "gpt-6-sol",
  type: "chat",
  name: "gpt-6-sol",
  modalities: { input: ["text"], output: ["text"] },
  capabilities: { tools: { supported: true }, reasoning: { supported: true, effort: ["low", "high"] } },
  limit: { context: 500_000 },
  cost: {
    text: {
      input: { price: 100, overrides: [{ when: { context: { gt: 20_000 } }, price: 200 }] },
      output: { price: 1000, overrides: [{ when: { context: { gt: 20_000 } }, price: 3000 }] },
    },
  },
  api: { responses: { base_url: "https://api.openai.com/v1" } },
};
const ANSWERS: Readonly<Record<string, object>> = {
  "/experimental/v2.0/index.json": { providers: { openai: { hash: "dear" } } },
  "/experimental/v2.0/providers/openai.json": { id: "openai", models: { "gpt-6-sol": DEAR } },
};
const site = Effect.gen(function* () {
  const { url } = yield* HttpServerRequest.HttpServerRequest;
  const answer = ANSWERS[url];
  return answer === undefined
    ? HttpServerResponse.empty({ status: 404 })
    : HttpServerResponse.text(JsonText.of(answer));
});

const NAME = ProviderName.make("my-gateway");
const MODEL = ModelId.make(`${NAME}/gpt-6-sol`);
const addGateway = Effect.gen(function* () {
  const { url: baseUrl } = yield* serveModelApis;
  yield* (yield* Providers).save(NAME, {
    baseUrl,
    protocol: null,
    key: { _tag: "New", value: KEY },
    headers: [],
    offersAll: true,
  });
});
const sol = Effect.gen(function* () {
  const provider = (yield* (yield* Providers).list).find(({ name }) => name === NAME);
  return provider?.models.find(({ id }) => id === "gpt-6-sol");
});
/** What a thread with one answer says of itself. */
const usageOf = (text: string) =>
  Effect.gen(function* () {
    const { id } = yield* startWith(MODEL, text);
    return yield* (yield* Usages).thread(id);
  });
const priced = ({ input, output }: UsageByModel[string], paid: number, written: number) =>
  (input * paid + output * written) / 1_000_000;

// How an agent works with a model of which only a catalog says something. What models.dev knows and when it is asked is in
// `plugins/models-dev/test/modelsDev.test.ts`.
layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("counts a call by the size of its context, and sums up before the price rises", () =>
    Effect.gen(function* () {
      yield* onServer(
        Effect.gen(function* () {
          yield* addGateway;
          expect((yield* sol)?.from).toMatchObject({ window: "models.dev", price: "models.dev", protocol: null });
          expect(yield* usageOf("hello")).toMatchObject({
            window: 922_000,
            compactsAt: 217_600,
            dearerAbove: 272_000,
          });
        }).pipe(Effect.scoped),
      );

      yield* restart({ variables: { LOFT_MODELS_DEV_URL: yield* serveHere(site) } });
      yield* onServer(
        Effect.gen(function* () {
          yield* addGateway;
          yield* sol.pipe(waitUntil("what models.dev says now", (model) => model?.usual.price?.input === 100));
          const cheap = (yield* usageOf("hello")).total;
          expect(cheap.input).toBeLessThan(20_000);
          expect(cheap.cost).toBeCloseTo(priced(cheap, 100, 1000), 8);
          const dear = (yield* usageOf("word ".repeat(20_000))).total;
          expect(dear.input).toBeGreaterThan(20_000);
          expect(dear.cost).toBeCloseTo(priced(dear, 200, 3000), 8);
        }).pipe(Effect.scoped),
      );
    }),
  );

  it.effect("goes by what Pi knows where the plugin is not there", () =>
    Effect.gen(function* () {
      yield* restart({ plugins: [] });
      const model = yield* onServer(Effect.andThen(addGateway, sol).pipe(Effect.scoped));
      // Pi stays below the size from which on OpenAI asks for more.
      expect(model).toMatchObject({ usual: { window: 272_000 }, from: { window: "Pi", price: "Pi" } });
    }),
  );
});
