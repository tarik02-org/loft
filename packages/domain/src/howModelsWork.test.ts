import { EngineId } from "@loft/domain/Engine";
import type { Effort, ModelFacts } from "@loft/domain/Model";
import { ModelId, NOTHING_KNOWN } from "@loft/domain/Model";
import { expect, it } from "vite-plus/test";

import { dearerAt, workFor } from "./howModelsWork.ts";
import { layersOf, resolve } from "./Settings.ts";
import type { Settings } from "./Settings.ts";

const PI = EngineId.make("pi");
const place = (name: string, settings: Settings) => ({ id: name.toLowerCase(), name, settings });
const at = (global: Settings, zone: Settings = {}, project: Settings = {}) =>
  resolve(layersOf(global, place("Work", zone), [place("Site", project)]));

const model = (
  name: string,
  facts: Partial<ModelFacts> = {},
  efforts: ReadonlyArray<Effort> = ["off", "low", "medium", "high"],
) => ({
  id: ModelId.make(`cpa/${name}`),
  efforts,
  defaultEffort: "medium" as const,
  facts: { ...NOTHING_KNOWN, efforts, ...facts },
});
const tokens = (input: number, output: number) => ({ input, output, cacheRead: input / 10, cacheWrite: input });

// As their makers say it: `docs/internals/models.md`.
const GPT = model("gpt-6.1-sol", {
  window: 1_050_000,
  longestInput: 922_000,
  price: { ...tokens(5, 30), tiers: [{ above: 272_000, ...tokens(10, 45) }] },
});
const HAIKU = model("claude-haiku-5-5", {
  window: 200_000,
  price: { ...tokens(1, 5), tiers: [{ above: 100_000, ...tokens(5, 25) }] },
});
const OPUS = model("claude-opus-5-6", { window: 1_000_000, price: { ...tokens(5, 25), tiers: [] } });

const NOTHING = at({});
const work = (settings: ReturnType<typeof at>, of = OPUS, chosen: Parameters<typeof workFor>[3] = {}, engine = PI) =>
  workFor(settings, of, engine, chosen);

it("goes by the narrowest place, and in one place by the model before its family, for each setting by itself", () => {
  const general = {
    modelSettings: { Claude: { effort: "low", context: 400_000 }, [OPUS.id]: { effort: "high" } },
  } satisfies Settings;
  expect(work(at(general))).toMatchObject({ effort: "high", context: 400_000 });
  // The project says one thing of the family, and that comes before what a wider place says of the model.
  expect(work(at(general, {}, { modelSettings: { Claude: { effort: "off" } } }))).toMatchObject({
    effort: "off",
    context: 400_000,
  });
  expect(work(at(general), GPT)).toMatchObject({ effort: "medium", context: 272_000 });
});

it("takes what is said of any other model only for what no place says of this one", () => {
  const settings = at(
    { modelSettings: { Claude: { effort: "low" } } },
    {},
    { modelSettings: { "*": { effort: "high", context: 200_000 } } },
  );
  expect(work(settings)).toMatchObject({ effort: "low", context: 200_000 });
  expect(work(settings, GPT)).toMatchObject({ effort: "high", context: 200_000 });
});

it("has options for each engine by itself, those of the narrowest place first", () => {
  const settings = at(
    { modelSettings: { Claude: { options: { pi: { temperature: 1, topP: 1 }, claude: { mostDollars: 3 } } } } },
    { modelSettings: { Claude: { options: { pi: { temperature: 0.5 } } } } },
  );
  expect(work(settings).options).toEqual({ temperature: 0.5, topP: 1 });
  expect(work(settings, OPUS, {}, EngineId.make("claude")).options).toEqual({ mostDollars: 3 });
  expect(work(settings, GPT).options).toEqual({});
});

it("takes what a person chose before settings, and says what would be usual", () => {
  const settings = at({ modelSettings: { "*": { effort: "low", context: 200_000 } } });
  expect(work(settings, OPUS, { effort: "high", context: 1_000_000 })).toMatchObject({
    effort: "high",
    usualEffort: "low",
    context: 1_000_000,
    usualContext: 200_000,
  });
});

const limitsOf = (effort: Effort, context: number, models = "*") => ({
  limits: [
    { models, most: { effort } },
    { models, most: { context } },
  ],
});

it("adds the limits of all places up: the lowest counts, and offers nothing beyond it", () => {
  const settings = at(limitsOf("low", 400_000), {}, limitsOf("high", 200_000));
  const seen = work(settings, OPUS, { effort: "high", context: 1_000_000 });
  expect(seen).toMatchObject({ effort: "low", efforts: ["off", "low"], context: 200_000, contexts: [200_000] });
  // Who says so, for a person.
  expect(seen.limits.effort?.source.kind).toBe("global");
  expect(seen.limits.context?.source).toMatchObject({ kind: "project", name: "Site" });
  // It is no limit for other models.
  expect(work(at(limitsOf("low", 200_000, "GPT")), OPUS, { effort: "high" }).effort).toBe("high");
});

it("falls to the next lower effort that the model has, and to its lowest where there is none", () => {
  const some = model("claude-some", {}, ["low", "high"]);
  expect(work(NOTHING, some, { effort: "medium" }).effort).toBe("low");
  expect(work(NOTHING, some, { effort: "max" }).effort).toBe("high");
  expect(work(NOTHING, some, { effort: "off" }).effort).toBe("low");
  // It can do no less than its lowest, whatever a limit says.
  expect(work(at({ limits: [{ models: "*", most: { effort: "off" } }] }), some)).toMatchObject({
    effort: "low",
    efforts: ["low"],
  });
});

it("says which level a model does not have, but not where a limit is why it is another", () => {
  const some = model("claude-some", {}, ["low", "high"]);
  expect(work(NOTHING, some, { effort: "off" })).toMatchObject({ effort: "low", lacked: "off" });
  expect(work(at({ modelSettings: { "*": { effort: "off" } } }), some)).toMatchObject({ effort: "low", lacked: "off" });
  expect(work(NOTHING, some, { effort: "high" }).lacked).toBeUndefined();
  // Its usual one is nobody's wish.
  expect(work(NOTHING, some).lacked).toBeUndefined();
  const limited = at({ limits: [{ models: "*", most: { effort: "low" } }] });
  expect(work(limited, some, { effort: "max" })).toMatchObject({ effort: "low", lacked: undefined });
  expect(work(limited, some, { effort: "off" }).lacked).toBe("off");
});

it("asks a model of which nobody knows whether it thinks for that only if a person says so", () => {
  const unknown = {
    ...model("mystery"),
    efforts: ["off"] as const,
    defaultEffort: "off" as const,
    facts: NOTHING_KNOWN,
  };
  const settings = at({ modelSettings: { "*": { effort: "high" } } });
  expect(workFor(settings, unknown, PI, {}).effort).toBe("off");
  expect(workFor(settings, unknown, PI, { effort: "low" }).effort).toBe("low");
  expect(workFor(settings, unknown, PI, {})).toMatchObject({ context: null, contexts: [] });
});

it("uses as much of the window as is not dearer, and offers all that the model takes in", () => {
  expect(work(NOTHING, GPT)).toMatchObject({ context: 272_000, contexts: [272_000, 400_000, 922_000] });
  expect(work(NOTHING, HAIKU)).toMatchObject({ context: 100_000, contexts: [100_000, 200_000] });
  expect(work(NOTHING, OPUS)).toMatchObject({ context: 1_000_000, contexts: [200_000, 400_000, 1_000_000] });
  // Nobody uses more than there is.
  expect(work(NOTHING, HAIKU, { context: 400_000 }).context).toBe(200_000);
  // A limit between two sizes is one to choose.
  const limited = at({ limits: [{ models: "*", most: { context: 300_000 } }] });
  expect(work(limited, GPT).contexts).toEqual([272_000, 300_000]);
});

it("says how much dearer a size is", () => {
  expect([dearerAt(GPT.facts, 272_000), dearerAt(GPT.facts, 400_000)]).toEqual([null, 2]);
  expect([dearerAt(HAIKU.facts, 100_000), dearerAt(HAIKU.facts, 200_000)]).toEqual([null, 5]);
  expect([dearerAt(OPUS.facts, 1_000_000), dearerAt(NOTHING_KNOWN, 1_000_000)]).toEqual([null, null]);
});

it("takes the level that was asked for in whatever order a provider names them, and the lowest under a low limit", () => {
  const mixed = model("mixed", {}, ["high", "low", "medium"]);
  expect(work(NOTHING, mixed, { effort: "high" })).toMatchObject({
    effort: "high",
    efforts: ["low", "medium", "high"],
  });
  expect(work(at({ limits: [{ models: "*", most: { effort: "off" } }] }), mixed)).toMatchObject({
    effort: "low",
    efforts: ["low"],
  });
});

it("has the provider keep what an agent has said for an hour, and what a subagent has for five minutes", () => {
  const both = { ...OPUS, lifetimes: [5, 60] };
  const cacheOf = (settings: Settings, chosen = {}, isSubagent = false, of: typeof OPUS = both) =>
    workFor(at(settings), of, PI, chosen, isSubagent).cache;
  expect([cacheOf({}), cacheOf({}, {}, true)]).toEqual([60, 5]);
  const said = { modelSettings: { Claude: { cache: 5, subagentCache: 60 } } } satisfies Settings;
  expect([cacheOf(said), cacheOf(said, {}, true)]).toEqual([5, 60]);
  expect([cacheOf(said, { cache: 60 }), cacheOf(said, { cache: 5 }, true)]).toEqual([60, 5]);
  // Never for longer than was asked for, if there is something shorter.
  expect(cacheOf({}, { cache: 30 })).toBe(5);
  // Nothing to choose, nothing to say.
  expect(cacheOf(said, {}, false, OPUS)).toBeNull();
});
