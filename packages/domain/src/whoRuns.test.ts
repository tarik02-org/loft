import { EngineId } from "@loft/domain/Engine";
import { familyOf, ModelId } from "@loft/domain/Model";
import { restrictionInWords, whichOf } from "@loft/domain/Restriction";
import type { Restriction } from "@loft/domain/Restriction";
import { expect, it } from "vite-plus/test";

import { layersOf, resolve } from "./Settings.ts";
import type { Resolved, Settings } from "./Settings.ts";
import {
  allowedIn,
  eachModel,
  enginesFor,
  hindranceOf,
  missedFor,
  modelCatalog,
  routesFor,
  sameAs,
} from "./whoRuns.ts";
import { ZoneId } from "./Zone.ts";
import { onlyIn } from "./Zones.ts";

const [PI, CLAUDE, OTHER] = [EngineId.make("pi"), EngineId.make("claude"), EngineId.make("antigravity")];
const [OPUS, SONNET, SOL, GEMINI] = [
  "cpa/claude-opus-5-6",
  "cpa/claude-sonnet-5-6",
  "cpa/gpt-6.1-sol",
  "own/gemini-pro",
].map((id) => ModelId.make(id)) as [ModelId, ModelId, ModelId, ModelId];
const DIRECT = ModelId.make("direct/claude-opus-5-6");

/** Pi came first and runs all; the other two what they can. */
const MODELS = [
  ...[OPUS, SONNET, SOL, GEMINI, DIRECT].map((id) => ({ id, engine: PI })),
  ...[OPUS, SONNET, DIRECT].map((id) => ({ id, engine: CLAUDE })),
  ...[OPUS, GEMINI].map((id) => ({ id, engine: OTHER })),
];

const place = (name: string, settings: Settings) => ({ id: name.toLowerCase(), name, settings });
const at = (global: Settings, zone: Settings = {}, project: Settings = {}) =>
  resolve(layersOf(global, place("Work", zone), [place("Site", project)]));

const on = (engine: EngineId) => ({ engine });
const only = (models: string, by: Restriction["by"]): Restriction => ({ models, rule: "only", by });
const never = (models: string, by: Restriction["by"]): Restriction => ({ models, rule: "never", by });

const left = (...places: [Settings, Settings?, Settings?]) =>
  allowedIn(at(...places), MODELS).map(({ id, engine }) => `${id} ${engine}`);

it("holds to what is forbidden for a model also when no catalog says any more whose that is", () => {
  const made = "anthropic/claude-opus-5-6";
  const settings = at({ restrictions: [never(whichOf({ id: OPUS, made }), { provider: "cpa" })] });
  const offered = (all: ReadonlyArray<{ readonly id: ModelId; readonly made?: string }>) =>
    allowedIn(
      settings,
      all.map((one) => ({ ...one, engine: PI })),
    ).map(({ id }) => id);
  const FAST = ModelId.make("cpa/claude-opus-5-6-fast");
  expect(offered([{ id: OPUS, made }, { id: DIRECT, made }, { id: FAST }])).toEqual([DIRECT, FAST]);
  expect(offered([{ id: OPUS }, { id: DIRECT }, { id: FAST }])).toEqual([DIRECT, FAST]);
  // Called alike, and known to be another one's.
  expect(offered([{ id: OPUS, made: "others/claude-opus-5-6" }])).toEqual([OPUS]);
});

it("knows the family of a model by its name, whoever provides it", () => {
  const ids = [
    "cpa/claude-opus-5-6",
    "openrouter/openai/gpt-6-sol",
    "cpa/gemini-pro",
    "cpa/o4-mini",
    "cpa/chatglm-4",
    "cpa/big-pickle",
  ];
  expect(ids.map((id) => familyOf(ModelId.make(id)))).toEqual(["Claude", "GPT", "Gemini", "GPT", "GLM", undefined]);
});

it("runs a model on what came first where nobody says anything, or on what the thread has", () => {
  expect(enginesFor(at({}), MODELS, OPUS)).toEqual([PI, CLAUDE, OTHER]);
  expect(enginesFor(at({}), MODELS, OPUS, CLAUDE)).toEqual([CLAUDE, PI, OTHER]);
  expect(enginesFor(at({}), MODELS, SOL, CLAUDE)).toEqual([PI]);
  expect(enginesFor(at({}), MODELS, ModelId.make("cpa/gone"))).toEqual([]);
});

it("goes by the narrowest place, and in one place by the model before its family", () => {
  const all = { engines: { Claude: on(CLAUDE), "*": on(PI) } };
  const first = (model: ModelId, ...places: ReadonlyArray<Settings>) =>
    enginesFor(at(all, ...places), MODELS, model)[0];
  expect([OPUS, SONNET, SOL].map((model) => first(model))).toEqual([CLAUDE, CLAUDE, PI]);
  // What is named counts before what the thread had.
  expect(enginesFor(at(all), MODELS, OPUS, PI)[0]).toBe(CLAUDE);
  const ofModel = { engines: { Claude: on(PI), [OPUS]: on(OTHER) } };
  expect([OPUS, SONNET].map((model) => first(model, ofModel))).toEqual([OTHER, PI]);
  expect(first(OPUS, { engines: { [OPUS]: on(OTHER) } }, { engines: { Claude: on(PI) } })).toBe(PI);
});

it("takes the word for any other only where no place speaks of the model", () => {
  const all = { engines: { Claude: on(CLAUDE) } };
  const project = { engines: { "*": on(OTHER) } };
  expect(enginesFor(at(all, {}, project), MODELS, SONNET)[0]).toBe(CLAUDE);
  expect(enginesFor(at(all, {}, project), MODELS, GEMINI)[0]).toBe(OTHER);
  expect(enginesFor(at({ engines: { "*": on(PI) } }, {}, project), MODELS, GEMINI)[0]).toBe(OTHER);
});

it("has the next one run a model whose engine is off, or may not", () => {
  const all = { engines: { Claude: on(CLAUDE) } };
  const project = { engines: { [OPUS]: on(OTHER) } };
  const without = MODELS.filter(({ engine }) => engine !== OTHER);
  // What a wider place names comes before what came first.
  expect(enginesFor(at(all, {}, project), without, OPUS)).toEqual([CLAUDE, PI]);
  const restricted = { ...project, restrictions: [never(OPUS, on(OTHER))] };
  expect(enginesFor(at(all, {}, restricted), MODELS, OPUS)).toEqual([CLAUDE, PI]);
});

it("adds restrictions of all places up, and none loosens another", () => {
  const all = { restrictions: [only("Claude", on(CLAUDE))] };
  expect(left(all)).toEqual([
    `${SOL} pi`,
    `${GEMINI} pi`,
    `${OPUS} claude`,
    `${SONNET} claude`,
    `${DIRECT} claude`,
    `${GEMINI} antigravity`,
  ]);
  expect(left(all, { restrictions: [never("Claude", { provider: "direct" })] })).not.toContain(`${DIRECT} claude`);
  // A narrower place that names another engine leaves none.
  const none = left(all, {}, { restrictions: [only(OPUS, on(PI))] });
  expect(none.filter((one) => one.startsWith(OPUS))).toEqual([]);
  expect(none).toContain(`${SONNET} claude`);
  expect(left({}, {}, { restrictions: [only("*", { provider: "own" })] })).toEqual([
    `${GEMINI} pi`,
    `${GEMINI} antigravity`,
  ]);
});

it("has nothing of a provider that is turned off, also where a place has it switched on", () => {
  const off = MODELS.map((one) => (one.id === DIRECT || one.id === GEMINI ? one : { ...one, isOff: true }));
  const settings = at(
    {},
    {},
    { providers: { cpa: true }, engines: { Claude: { engine: CLAUDE, providers: ["cpa"] } } },
  );
  expect([...new Set(allowedIn(settings, off).map(({ id }) => id))]).toEqual([GEMINI, DIRECT]);
  expect(routesFor(settings, off, OPUS)).toEqual([]);
  // It counts before what places say.
  const said = at({ providers: { cpa: false } });
  expect(hindranceOf(said, off, { model: OPUS, engine: CLAUDE })).toEqual({ _tag: "Off", provider: "cpa" });
  expect(hindranceOf(said, off, { model: DIRECT, engine: CLAUDE })).toBeUndefined();
});

it("says what is in the way of a thread, and where that is said", () => {
  const rule = only("Claude", on(CLAUDE));
  const settings = at({}, { restrictions: [never("GPT", { provider: "cpa" })] }, { restrictions: [rule] });
  expect(hindranceOf(settings, MODELS, { model: OPUS, engine: CLAUDE })).toBeUndefined();
  const site = { kind: "project", id: "site", name: "Site" };
  expect(hindranceOf(settings, MODELS, { model: OPUS, engine: PI })).toEqual({
    _tag: "Restriction",
    said: { source: site, value: rule },
  });
  // Nothing was found that may run it.
  expect(hindranceOf(settings, MODELS, { model: SOL, engine: null })).toMatchObject({
    _tag: "Restriction",
    said: { source: { name: "Work" } },
  });
  expect(hindranceOf(settings, MODELS, { model: OPUS, engine: null })).toBeUndefined();
  // That nobody offers it is no rule.
  expect(hindranceOf(settings, MODELS, { model: ModelId.make("x/gone"), engine: null })).toBeUndefined();
  expect(hindranceOf(at({ providers: { cpa: false } }), MODELS, { model: OPUS, engine: CLAUDE })).toEqual({
    _tag: "Provider",
    provider: "cpa",
    source: { kind: "global", id: null, name: "Everywhere" },
  });
});

it("puts a restriction in words", () => {
  const names = { engine: (id: EngineId) => (id === CLAUDE ? "Claude Agent" : id), model: () => "Claude Opus 5.6" };
  expect(restrictionInWords(only("Claude", on(CLAUDE)), names)).toBe("All Claude models only on Claude Agent");
  expect(restrictionInWords(never(OPUS, on(PI)), names)).toBe("Claude Opus 5.6 never on pi");
  expect(restrictionInWords(never("*", { provider: "cpa" }), names)).toBe("All models never through cpa");
});

it("tells of the engine that would run a model if it was on, and not of one that may not", () => {
  const settings = at({ engines: { Claude: on(CLAUDE), "*": on(PI) } });
  expect(missedFor(settings, [PI], { id: OPUS })).toBe(CLAUDE);
  expect(missedFor(settings, [PI, CLAUDE], { id: OPUS })).toBeUndefined();
  expect(missedFor(settings, [PI], { id: SOL })).toBeUndefined();
  const restricted = at({ engines: { Claude: on(CLAUDE) }, restrictions: [never("Claude", on(CLAUDE))] });
  expect(missedFor(restricted, [PI], { id: OPUS })).toBeUndefined();
});

const [VIA_CPA, VIA_ANT, FAST] = ["cpa/claude-opus-5-6", "ant/claude-opus-5.6", "cpa/claude-opus-5-6-fast"].map((id) =>
  ModelId.make(id),
) as [ModelId, ModelId, ModelId];
const made = "anthropic/claude-opus-5-6";
/** One model of two providers, which only the catalogs know, and one that is only called alike. */
const SHARED = [PI, CLAUDE].flatMap((engine) => [
  { id: VIA_CPA, engine, made },
  { id: VIA_ANT, engine, made },
  { id: FAST, engine },
]);
const ways = (settings: Settings, id: ModelId, preferred?: EngineId) =>
  routesFor(at(settings), SHARED, id, preferred).map((one) => `${one.engine} ${one.id}`);

it("takes the same model of another provider only where it is certain that it is the same", () => {
  expect(ways({}, VIA_ANT)).toEqual([`pi ${VIA_ANT}`, `claude ${VIA_ANT}`, `pi ${VIA_CPA}`, `claude ${VIA_CPA}`]);
  expect(ways({}, FAST)).toEqual([`pi ${FAST}`, `claude ${FAST}`]);
  expect(ways({}, VIA_ANT, CLAUDE)[0]).toBe(`claude ${VIA_ANT}`);
});

const through = (provider: string) => ({ engines: { Claude: { engine: CLAUDE, providers: [provider] as const } } });
it("goes through the provider that a default names, and through another one where that has not the model", () => {
  expect(ways(through("ant"), VIA_CPA).slice(0, 2)).toEqual([`claude ${VIA_ANT}`, `claude ${VIA_CPA}`]);
  expect(ways(through("gone"), VIA_CPA)[0]).toBe(`claude ${VIA_CPA}`);
  expect(ways({ ...through("ant"), providers: { ant: false } }, VIA_CPA)[0]).toBe(`claude ${VIA_CPA}`);
  // The provider that was asked for may not be used, and another one has the same.
  expect(ways({ providers: { ant: false } }, VIA_ANT)).toEqual([`pi ${VIA_CPA}`, `claude ${VIA_CPA}`]);
});

it("means one model of all who provide it by whose it is, and one of a single provider by its ID", () => {
  const which = whichOf({ id: VIA_CPA, made });
  const spared = (models: string) =>
    allowedIn(at({ restrictions: [never(models, on(PI))] }), SHARED).flatMap(({ id, engine }) =>
      engine === PI ? [id] : [],
    );
  expect(spared(which)).toEqual([FAST]);
  expect(spared(VIA_CPA)).toEqual([VIA_ANT, FAST]);
  expect(whichOf({ id: FAST })).toBe(FAST);
  const both = { engines: { [which]: on(PI), Claude: on(CLAUDE) } };
  expect(ways(both, VIA_ANT)[0]).toBe(`pi ${VIA_ANT}`);
});

it("takes away what is of a provider that is not for the zone, and says so before all else that settings say", () => {
  const [home, work] = [ZoneId.make("home"), ZoneId.make("work")];
  const besides = { _tag: "All" as const, except: [work] };
  const models = MODELS.map((one) =>
    one.id === GEMINI ? one : Object.assign({ zones: one.id === DIRECT ? onlyIn(home) : besides }, one),
  );
  const inWork = at({ providers: { cpa: false } });
  const inHome = resolve(layersOf({}, { id: home, name: "Home", settings: {} }, []));
  const later = resolve(layersOf({}, { id: "later", name: "Later", settings: {} }, []));
  const ids = (settings: Resolved) => new Set(allowedIn(settings, models).map(({ id }) => id));
  expect(ids(inWork)).toEqual(new Set([GEMINI]));
  expect(ids(inHome)).toEqual(new Set([OPUS, SONNET, SOL, GEMINI, DIRECT]));
  expect(ids(later)).toEqual(new Set([OPUS, SONNET, SOL, GEMINI]));
  // What holds everywhere is of no zone.
  expect(ids(resolve(layersOf({}, undefined, [])))).toEqual(ids(inHome));
  expect(hindranceOf(inWork, models, { model: OPUS, engine: PI })).toEqual({
    _tag: "Zone",
    provider: "cpa",
    source: { kind: "zone", id: "work", name: "Work" },
  });
  expect(hindranceOf(later, models, { model: OPUS, engine: PI })).toBeUndefined();
});

it("offers the same ordered routes in a catalog as for a single model, even when harnesses disagree", () => {
  const offered = [
    ...SHARED,
    { id: VIA_CPA, engine: OTHER, made: "another" },
    { id: VIA_ANT, engine: OTHER, zones: onlyIn(ZoneId.make("home")) },
    { id: DIRECT, engine: PI, made: FAST },
  ];
  const settings = at({ ...through("ant"), restrictions: [never(VIA_CPA, on(PI))] });
  const expected = [VIA_CPA, FAST, VIA_CPA, VIA_ANT].map((id) => routesFor(settings, offered, id));
  expect(eachModel(settings, offered)).toEqual(expected);
  const catalog = modelCatalog(settings, offered);
  for (const id of [VIA_CPA, VIA_ANT, FAST, DIRECT]) {
    expect(catalog.same(id)).toEqual(sameAs(offered, id));
  }
});

it("does not search the whole catalog for each model", () => {
  let reads = 0;
  const models = Array.from({ length: 500 }, (_, index) => {
    const id = ModelId.make(`own/model-${index}`);
    return {
      engine: PI,
      get id() {
        reads++;
        return id;
      },
    };
  });
  expect(eachModel(at({}), models)).toHaveLength(models.length);
  expect(reads).toBeLessThan(30 * models.length);
});
