import { expect, it } from "vite-plus/test";

import { makersOf, serviceOf } from "./documents.ts";

/** As models.dev has it, without what is not read. */
const served = (id: string, more: object = {}) => ({
  id,
  type: "chat",
  name: id.toUpperCase(),
  modalities: { input: ["text", "image/png"], output: ["text"] },
  capabilities: { tools: { supported: true }, reasoning: { supported: true, effort: ["none", "low", "high"] } },
  limit: { context: 1_050_000, input: 922_000, output: 128_000 },
  cost: { text: { input: { price: 2, cache: { read: 0.1 } }, output: { price: 10 } } },
  api: { responses: { base_url: "https://api.example.com/v1" } },
  ...more,
});
const service = (...models: ReadonlyArray<object>) =>
  serviceOf({ id: "example", models: Object.fromEntries(models.map((model, index) => [String(index), model])) });
const entry = (more: object) => service(served("one", more), served("fine"))?.models.find(({ id }) => id === "one");
const costing = (input: object, output: object = { price: 10 }, more: object = {}) =>
  entry({ cost: { text: { input, output }, ...more } })?.price;

it("takes what is needed of a model", () => {
  expect(service(served("one", { canonical_id: "maker/one" }))).toEqual({
    id: "example",
    speaks: [{ protocol: "openai-responses", baseUrl: "https://api.example.com/v1" }],
    models: [
      {
        id: "one",
        made: "maker/one",
        name: "ONE",
        window: 1_050_000,
        longestInput: 922_000,
        longestAnswer: 128_000,
        efforts: ["off", "low", "high"],
        takes: ["text", "image"],
        makes: ["text"],
        price: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2, tiers: [] },
        protocol: "openai-responses",
      },
    ],
  });
});

it("has the prices of each size of the context, the smallest first", () => {
  const cache = { read: 0.01, write: { "1h": 0.2, "5m": 0.125 } };
  const large = { read: 0.05, write: { "1h": 1, "5m": 0.625 } };
  // https://platform.claude.com/docs/en/about-claude/pricing: Haiku 5.5.
  expect(
    costing(
      { price: 0.1, cache, overrides: [{ when: { context: { gt: 100_000 } }, price: 0.5, cache: large }] },
      { price: 0.5, overrides: [{ when: { context: { gt: 100_000 } }, price: 2.5 }] },
    ),
  ).toEqual({
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    cacheWrite: 0.125,
    tiers: [{ above: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 }],
  });
  const several = costing({
    price: 1,
    overrides: [
      { when: { context: { gte: 128_000 } }, price: 3 },
      { when: { context: { gt: 32_000 } }, price: 2 },
    ],
  });
  expect(several?.tiers).toEqual([
    { above: 32_000, input: 2, output: 10, cacheRead: 2, cacheWrite: 2 },
    { above: 127_999, input: 3, output: 10, cacheRead: 3, cacheWrite: 3 },
  ]);
});

it("goes on with what became dearer earlier, where the input and the answer have sizes of their own", () => {
  const input = {
    price: 1,
    cache: { read: 0.1 },
    overrides: [{ when: { context: { gt: 100_000 } }, price: 2, cache: { read: 0.2 } }],
  };
  const output = { price: 5, overrides: [{ when: { context: { gt: 200_000 } }, price: 10 }] };
  expect(costing(input, output)?.tiers).toEqual([
    { above: 100_000, input: 2, output: 5, cacheRead: 0.2, cacheWrite: 2 },
    { above: 200_000, input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2 },
  ]);
});

it("leaves out prices of what Loft does not ask for, and has the dearest hour", () => {
  const overrides = [
    { when: { service_tier: { equals: "priority" } }, price: 9 },
    { when: { context: { gt: 272_000 }, service_tier: { equals: "flex" } }, price: 1 },
  ];
  expect(costing({ price: 2, overrides })?.tiers).toEqual([]);
  const multipliers = [
    { when: { batch: { equals: true } }, factor: 5 },
    { when: { any: [{ utc_hours: { gte: "01:00" } }], not: { holiday: { equals: "CN" } } }, factor: 2 },
  ];
  expect(costing({ price: 0.15 }, { price: 0.6 }, { multipliers })).toMatchObject({ input: 0.3, output: 1.2 });
});

it("takes no value that cannot be", () => {
  expect(entry({ limit: { context: 0, output: -1 } })).not.toHaveProperty("window");
  expect(entry({ limit: { context: 0, output: -1 } })).not.toHaveProperty("longestAnswer");
  expect(entry({ limit: { context: 1000.5 } })).not.toHaveProperty("window");
  expect(entry({ limit: { context: 1e12 } })).not.toHaveProperty("window");
  // More than all of it.
  expect(entry({ limit: { context: 1000, input: 2000, output: 3000 } })).toMatchObject({ window: 1000 });
  expect(entry({ limit: { context: 1000, input: 2000, output: 3000 } })).not.toHaveProperty("longestInput");
  expect(costing({ price: -2 })).toBeUndefined();
  expect(costing({ price: 2, cache: { read: -1 } })).toBeUndefined();
  expect(costing({ price: 2, overrides: [{ when: { context: { gt: 1000 } }, price: -4 }] })).toBeUndefined();
  expect(costing({ price: 2_000_000 })).toBeUndefined();
  // That of a plan, and nobody is told that a model is free.
  expect(costing({ price: 0 }, { price: 0 })).toBeUndefined();
});

it("leaves out models that no agent can work with, and one that has another form", () => {
  const ids = service(
    served("fine"),
    served("fine-too"),
    served("deaf", { capabilities: { tools: { supported: false }, reasoning: { supported: false } } }),
    served("speaks", { modalities: { input: ["text"], output: ["text", "audio"] } }),
    served("embeds", { type: "embedding" }),
    { id: "strange" },
  )?.models.map(({ id }) => id);
  expect(ids).toEqual(["fine", "fine-too"]);
});

it("knows models that make images, and asks for one as at OpenAI only where a service has that way", () => {
  const image = (id: string, aisdk: string) =>
    served(id, {
      type: "image",
      release_date: "2026-10-28",
      modalities: { input: ["text", "image/png", "application/pdf"], output: ["text", "image/png"] },
      capabilities: { tools: { supported: false }, reasoning: { supported: false } },
      api: {
        "chat-completions": { base_url: "https://api.example.com/v1" },
        images: { base_url: "https://api.example.com/v1", sdk: { aisdk } },
      },
    });
  const models = service(served("fine"), image("theirs", "@ai-sdk/openai"), image("own", "@ai-sdk/example"))?.models;
  expect(models?.slice(1)).toMatchObject([
    { id: "theirs", takes: ["text", "image", "file"], makes: ["text", "image"], released: "2026-10-28" },
    { id: "own" },
  ]);
  expect(models?.map(({ protocol }) => protocol)).toEqual(["openai-responses", "openai-images", "openai-completions"]);
  // What it says of words would be taken for the price of an image.
  expect(models?.map(({ price }) => price !== undefined)).toEqual([true, false, false]);
});

it("refuses a document that is another one than it was", () => {
  expect(service()).toBeUndefined();
  expect(service(served("fine"), { id: "strange" }, { id: "stranger" })).toBeUndefined();
  expect(makersOf({ error: "Not found" })).toBeUndefined();
  expect(
    makersOf({
      "maker/one": {
        id: "maker/one",
        name: "One",
        tool_call: true,
        reasoning: true,
        modalities: { input: ["text"], output: ["text"] },
        limit: { context: 400_000, input: 272_000, output: 128_000 },
      },
    }),
  ).toEqual([
    {
      id: "maker/one",
      name: "One",
      window: 400_000,
      longestInput: 272_000,
      longestAnswer: 128_000,
      takes: ["text"],
      makes: ["text"],
    },
  ]);
});

it("prices the faster service tiers separately, including the longer context", () => {
  const input = { price: 2, overrides: [{ when: { context: { gt: 272000 } }, price: 4 }] };
  const multipliers = [
    { when: { service_tier: { equals: "priority" } }, factor: { text: 2 } },
    { when: { service_tier: { equals: "ultrafast" } }, factor: { text: 6 } },
    { when: { service_tier: { equals: "flex" } }, factor: { text: 0.5 } },
  ];
  const model = entry({ cost: { text: { input, output: { price: 10 } }, multipliers } });
  expect(model?.price?.input).toBe(2);
  expect(model?.rates).toMatchObject([
    { speed: "fast", price: { input: 4, output: 20 } },
    { speed: "ultrafast", price: { input: 12, tiers: [{ above: 272000, input: 24 }] } },
  ]);
});
