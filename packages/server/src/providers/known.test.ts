import type { KnownModel, ModelCatalog } from "@loft/plugin/server/ModelCatalog";
import * as Stream from "effect/Stream";
import { expect, it } from "vite-plus/test";

import { lookUp } from "./known.ts";

const ADDRESS = "https://api.example.com/v1";
const rates = { output: 10, cacheRead: 1, cacheWrite: 1, tiers: [] };
const FREE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tiers: [] };

const catalog = (says: Partial<KnownModel>, isOfEngine = false): ModelCatalog => ({
  name: isOfEngine ? "Of the engine" : "Of people",
  isOfEngine,
  presets: [],
  find: () => [
    {
      name: null,
      made: null,
      window: null,
      longestInput: null,
      longestAnswer: null,
      efforts: null,
      takes: null,
      makes: null,
      released: null,
      price: null,
      spoken: null,
      isOfService: true,
      ...says,
    },
  ],
  modelsAt: () => [],
  changes: Stream.empty,
});

it("says of no model that it costs nothing, whichever catalog does", () => {
  const { facts, from } = lookUp([catalog({ price: FREE })], ADDRESS, "one");
  expect([facts.price, from.price]).toEqual([null, null]);
  const price = { ...rates, input: 2 };
  // One that knows more is asked then.
  expect(lookUp([catalog({ price: FREE }), catalog({ price }, true)], ADDRESS, "one")).toMatchObject({
    facts: { price },
    from: { price: "Of the engine" },
  });
});

it("knows that something costs only what is said", () => {
  const price = { ...rates, input: 0 };
  expect(lookUp([catalog({ price })], ADDRESS, "one").facts.price).toEqual(price);
});

it("calls a model by its name, whichever catalog says that it is the latest", () => {
  expect(lookUp([catalog({ name: "One 5 (latest)" })], ADDRESS, "one").name).toBe("One 5");
});

const made = (...says: ReadonlyArray<string | null>) =>
  lookUp(
    says.map((one, index) => catalog({ made: one }, index > 0)),
    ADDRESS,
    "one",
  ).made;
it("knows whose a model is by one name, however catalogs write it, and says nothing where none knows", () => {
  expect(made("anthropic/claude-opus-5.6")).toBe("anthropic/claude-opus-5-6");
  expect(made(null, "anthropic/claude-opus-5-6")).toBe("anthropic/claude-opus-5-6");
  expect(made(null)).toBeNull();
});

const spoken = (baseUrl: string) => ({ protocol: "openai-responses" as const, baseUrl });
it("goes by what is made for people before what an engine has, but for how a model is spoken to", () => {
  const ofEngine = catalog({ window: 1000, takes: ["image"], spoken: spoken("https://tried.example") }, true);
  const ofPeople = catalog({ window: 2000, spoken: spoken("https://said.example") });
  expect(lookUp([ofEngine, ofPeople], ADDRESS, "one")).toMatchObject({
    facts: { window: 2000, takes: ["image"] },
    spoken: { baseUrl: "https://tried.example" },
    from: { window: "Of people", takes: "Of the engine", protocol: "Of the engine" },
  });
});
