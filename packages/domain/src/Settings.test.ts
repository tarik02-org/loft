import { ModelId } from "@loft/domain/Model";
import { PresetId } from "@loft/domain/Preset";
import type { Preset } from "@loft/domain/Preset";
import { ProfileId } from "@loft/domain/Profile";
import { ProjectId } from "@loft/domain/Project";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { Settings, allowsModel, layerOfThread, layersOf, modelOption, resolve, wakeLimitsIn } from "./Settings.ts";
import { setRoles } from "./SubagentRole.ts";

const place = (name: string, settings: Settings) => ({ id: name.toLowerCase(), name, settings });
const all = { model: ModelId.make("cpa/opus"), effort: "high", instructions: "Answer in Ukrainian." } as const;

const model = (zone?: Settings, project?: Settings) =>
  resolve(layersOf(all, zone && place("Work", zone), project ? [place("Site", project)] : [])).model;
const allowed = (project: Settings) => {
  const zone = place("Work", { providers: { openai: false } });
  const settings = resolve(layersOf(all, zone, [place("Site", project)]));
  return ["openai/gpt-6", "cpa/claude/x", "unheard/of"].map((id) => allowsModel(settings, ModelId.make(id)));
};

it("lets the narrower place win", () => {
  expect(model()).toEqual({ source: { kind: "global", id: null, name: "Everywhere" }, value: "cpa/opus" });
  expect(model({ model: ModelId.make("cpa/zone") })).toEqual({
    source: { kind: "zone", id: "work", name: "Work" },
    value: "cpa/zone",
  });
  expect(model({ model: ModelId.make("cpa/zone") }, {})?.value).toBe("cpa/zone");
  expect(model({ model: ModelId.make("cpa/zone") }, { model: ModelId.make("cpa/project") })?.value).toBe("cpa/project");
});

it("takes a profile wherever it takes a model", () => {
  const profile = ProfileId.make("p");
  const zone = place("Work", { model: { profile }, pluginOptions: { "notes/tidy": { profile } } });
  const settings = resolve(layersOf(all, zone, []));
  expect(settings.model?.value).toEqual({ profile });
  expect(modelOption(settings, "notes/tidy")?.value).toEqual({ profile });
});

it("takes the model of a role with its effort, and its words by themselves", () => {
  const [strong, cheap] = [ModelId.make("cpa/opus"), ModelId.make("cpa/haiku")];
  const { roles } = resolve(
    layersOf({ roles: { quick: { model: strong, effort: "high" }, hard: { purpose: "Puzzles" } } }, undefined, [
      place("Site", { roles: { quick: { model: cheap } } }),
      place("Dock", { roles: { quick: { purpose: "Counting boats" } } }),
    ]),
  );
  expect(roles.quick.model).toMatchObject({ source: { name: "Site" }, value: { model: cheap } });
  expect(roles.quick.model?.value.effort).toBeUndefined();
  expect(setRoles(roles)).toEqual([{ role: "quick", purpose: "Counting boats" }]);
});

it("adds instructions up, the widest first", () => {
  const { instructions } = resolve(
    layersOf(all, place("Work", { instructions: "No secrets in logs." }), [
      place("Site", { instructions: "Be brief." }),
    ]),
  );
  expect(instructions.map(({ source, value }) => [source.name, value])).toEqual([
    ["Everywhere", "Answer in Ukrainian."],
    ["Work", "No secrets in logs."],
    ["Site", "Be brief."],
  ]);
});

it("turns each provider on and off by itself", () => {
  expect(allowed({})).toEqual([false, true, true]);
  expect(allowed({ providers: { cpa: false } })).toEqual([false, false, true]);
  expect(allowed({ providers: { openai: true } })).toEqual([true, true, true]);
});

it("asks a thread last, for as long as it says something", () => {
  const thread = { id: "t", title: "Tides", settings: { settings: { eventWakesPerMinute: 100 }, until: 5000 } };
  const site = place("Site", { eventWakesPerMinute: 3, eventWakesPerHour: 30 });
  const at = (now: number, one: Parameters<typeof layerOfThread>[0] = thread) =>
    resolve([...layersOf(all, undefined, [site]), ...layerOfThread(one, now)]);
  expect(wakeLimitsIn(at(4999))).toEqual({ perMinute: 100, perHour: 30 });
  expect(at(4999).eventWakesPerMinute?.source).toEqual({ kind: "thread", id: "t", name: "Tides" });
  expect(wakeLimitsIn(at(5000))).toEqual({ perMinute: 3, perHour: 30 });
  expect(wakeLimitsIn(at(0, { id: "o", title: "Other" }))).toEqual({ perMinute: 3, perHour: 30 });
  expect(wakeLimitsIn(resolve([]))).toEqual({ perMinute: 10, perHour: 120 });
});

const isSettings = Schema.is(Settings);
const acceptsWait = (hours: number) => isSettings({ settleDoneAfterHours: hours });

it("accepts waits in whole minutes without changing stored hours", () => {
  expect([0, 1, 24, 3 / 60, 5 / 60, 31 / 60, 365 * 24].every(acceptsWait)).toBe(true);
  expect([-1, 0.001, 366 * 24].some(acceptsWait)).toBe(false);
});

it("keeps instance settings out of the cascade and attributes each override to its place", () => {
  const global = {
    files: { keepDays: 3 },
    updates: { kinds: {} },
    plugins: { coding: true, notes: false },
    approver: "helper",
    view: { look: "full" },
    panels: { isQuiet: true },
  } as const;
  const zone = place("Work", {
    plugins: { coding: false },
    approver: "nobody",
    glance: { order: [], hidden: ["notes"] },
  });
  const parent = place("Site", { view: { look: "calm" }, panels: { isQuiet: false } });
  const child = place("Page", { plugins: { notes: true } });
  const values = resolve(layersOf(global, zone, [parent, child]));
  expect(values).not.toHaveProperty("files");
  expect(values).not.toHaveProperty("updates");
  expect(values.approver).toMatchObject({ value: "nobody", source: { id: "work" } });
  expect(values.view).toMatchObject({ value: { look: "calm" }, source: { id: "site" } });
  expect(values.panels).toMatchObject({ value: { isQuiet: false }, source: { id: "site" } });
  expect(values.glance).toMatchObject({ value: { hidden: ["notes"] }, source: { id: "work" } });
  expect(values.plugins.get("coding")).toMatchObject({ value: false, source: { id: "work" } });
  expect(values.plugins.get("notes")).toMatchObject({ value: true, source: { id: "page" } });
});

it("inherits each failover choice separately and replaces the whole order, even with no backups", () => {
  expect(resolve([]).failover).toEqual({
    profiles: [],
    allowHarnessSwitch: false,
    maxFailoversPerTurn: 2,
    waitMinutes: 10,
    switchAfterWait: true,
    delaySeconds: 0,
  });

  const first = ProfileId.make("one");
  const second = ProfileId.make("two");
  const global = { failover: { profiles: [first], allowHarnessSwitch: true, delaySeconds: 30 } };
  const zone = place("Work", { failover: { maxFailoversPerTurn: 1, waitMinutes: 30 } });
  const site = place("Site", { failover: { profiles: [second, first] } });
  const layers = layersOf(global, zone, [site]);
  expect(resolve(layers).failover).toEqual({
    profiles: [second, first],
    allowHarnessSwitch: true,
    maxFailoversPerTurn: 1,
    waitMinutes: 30,
    switchAfterWait: true,
    delaySeconds: 30,
  });

  const docs = place("Docs", {
    failover: { profiles: [], allowHarnessSwitch: false, waitMinutes: 0, switchAfterWait: false, delaySeconds: 0 },
  });
  expect(resolve(layersOf(global, zone, [site, docs])).failover).toEqual({
    profiles: [],
    allowHarnessSwitch: false,
    maxFailoversPerTurn: 1,
    waitMinutes: 0,
    switchAfterWait: false,
    delaySeconds: 0,
  });
});

it("accepts only whole, nonnegative failover limits", () => {
  expect(isSettings({ failover: { maxFailoversPerTurn: 0 } })).toBe(true);
  expect(isSettings({ failover: { maxFailoversPerTurn: -1 } })).toBe(false);
  expect(isSettings({ failover: { maxFailoversPerTurn: 0.5 } })).toBe(false);
});

const accepts = (delaySeconds: number) => isSettings({ failover: { delaySeconds } });

it("accepts a failover delay of up to an hour in whole seconds", () => {
  expect([0, 15, 3600].every(accepts)).toBe(true);
  expect([-1, 0.5, 3601].some(accepts)).toBe(false);
});

const atOnce = (number: number) => ({ machines: { atOnce: number } });

it("gives each zone and project a share of its own, also by a preset that is used there", () => {
  const preset = (mode: "default" | "enforced", hold: Preset["holds"][number], number: number): Preset => ({
    id: PresetId.make(`${mode}-${number}`),
    name: mode,
    mode,
    priority: 0,
    holds: [hold],
    settings: atOnce(number),
  });
  const shares = (presets: ReadonlyArray<Preset>, inner: Settings = {}) =>
    resolve(
      layersOf(atOnce(20), place("Work", atOnce(3)), [place("Site", atOnce(10)), place("Page", inner)], presets),
    ).awakeShares.map(({ place: { id }, most }) => [id, most]);
  expect(shares([])).toEqual([
    ["work", 3],
    ["site", 10],
  ]);
  const onPage = { _tag: "Project", projectId: ProjectId.make("page") } as const;
  expect(shares([preset("default", onPage, 2)])).toEqual([
    ["work", 3],
    ["site", 10],
    ["page", 2],
  ]);
  expect(shares([preset("default", onPage, 2)], atOnce(4))).toContainEqual(["page", 4]);
  expect(shares([preset("enforced", onPage, 2)], atOnce(4))).toContainEqual(["page", 2]);
  expect(shares([preset("default", { _tag: "Everywhere" }, 1)])).toEqual([
    ["work", 3],
    ["site", 10],
  ]);
});
