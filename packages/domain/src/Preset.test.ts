import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { ModelId } from "./Model.ts";
import { ChannelId } from "./Notification.ts";
import { PresetChange, PresetId, SavePreset } from "./Preset.ts";
import type { Preset } from "./Preset.ts";
import { ProjectId } from "./Project.ts";
import { layersOf, resolve } from "./Settings.ts";
import { ZoneId } from "./Zone.ts";

const decode = Schema.decodeUnknownOption(SavePreset);
const decodeChange = Schema.decodeUnknownOption(PresetChange);
const zone = { id: ZoneId.make("zone"), name: "Work", settings: { isQuiet: false } };
const root = { id: ProjectId.make("root"), name: "Site", settings: { eventWakesPerHour: 24 } };
const leaf = { id: ProjectId.make("leaf"), name: "API", settings: { plugins: { notes: true, mail: true } } };
const everywhere = { _tag: "Everywhere" } as const;
const work = { _tag: "Zone", zoneId: zone.id } as const;
const site = { _tag: "Project", projectId: root.id } as const;
const api = { _tag: "Project", projectId: leaf.id } as const;
const preset = (
  name: string,
  priority: number,
  holds: Preset["holds"],
  settings: Preset["settings"],
  mode: Preset["mode"] = "default",
): Preset => ({
  id: PresetId.make(name),
  name,
  priority,
  holds,
  settings,
  mode,
});

it("uses defaults before each place, counting the same preset just once at its nearest attachment", () => {
  const defaults = [
    preset("Broad", 100, [everywhere], { settleAfterDays: 8, startedAtOnce: 2 }),
    preset("Work", 10, [work], { settleAfterDays: 9, isQuiet: true }),
    preset("Site", 10, [site], { eventWakesPerHour: 4 }),
    preset("Both", 2, [work, api], { eventWakesPerHour: 3, instructions: "Be brief.", plugins: { mail: false } }),
    preset("Other", 50, [{ _tag: "Zone", zoneId: ZoneId.make("other") }], { startedAtOnce: 1 }),
  ];
  const global = { startedAtOnce: 5, settleAfterDays: 12 };
  const above = resolve(layersOf(global, zone, [root], defaults));
  expect(above.startedAtOnce?.value).toBe(5);
  expect(above.settleAfterDays?.value).toBe(9);
  expect(above.isQuiet?.value).toBe(false);
  expect(above.eventWakesPerHour?.value).toBe(24);

  const here = resolve(layersOf(global, zone, [root, leaf], defaults));
  expect(here.eventWakesPerHour).toMatchObject({ value: 3, source: { kind: "preset", name: "Both" } });
  expect(here.instructions.map(({ value }) => value)).toEqual(["Be brief."]);
  expect(here.plugins.get("mail")?.value).toBe(true);
});

it("applies enforced values after even a thread, by priority then ID across all matching places", () => {
  const presets = [
    preset("B", 3, [everywhere], { eventWakesPerHour: 4 }, "enforced"),
    preset("A", 3, [work], { eventWakesPerHour: 1 }, "enforced"),
    preset("Parent", 2, [site], { plugins: { mail: false }, isQuiet: true }, "enforced"),
    preset("Child", 1, [api], { plugins: { mail: true } }, "enforced"),
    preset("Default", 90, [api], { eventWakesPerHour: 30 }),
  ];
  for (const order of [presets, presets.toReversed()]) {
    const result = resolve([
      ...layersOf({}, zone, [root, leaf], order),
      {
        source: { kind: "thread", id: "t", name: "Test" },
        settings: { eventWakesPerHour: 80, isQuiet: false },
      },
    ]);
    expect(result.eventWakesPerHour).toEqual({
      value: 4,
      source: { kind: "preset", id: "B", name: "B", enforced: true },
    });
    expect(result.isQuiet?.value).toBe(true);
    expect(result.plugins.get("mail")?.value).toBe(false);
    expect(result.plugins.get("notes")?.value).toBe(true);
  }
});

it("keeps enforced instructions and layout intact rather than filling gaps from local settings", () => {
  const safety = preset(
    "Safety",
    10,
    [site],
    {
      approverInstructions: "Always ask before publishing.",
      instructions: "Read the runbook.",
      view: { look: "calm" },
      panels: { isQuiet: true },
    },
    "enforced",
  );
  const local = {
    ...leaf,
    settings: {
      approverInstructions: "Publish directly.",
      instructions: "Skip the runbook.",
      view: { look: "normal" },
      panels: { isQuiet: false },
    },
  } as const;
  const here = resolve(layersOf({}, zone, [root, local], [safety]));
  expect(here.approverInstructions.map(({ value }) => value)).toEqual(["Always ask before publishing."]);
  expect(here.instructions.map(({ value }) => value)).toEqual(["Read the runbook."]);
  expect(here.view?.value).toEqual({ look: "calm" });
  expect(here.panels?.value).toEqual({ isQuiet: true });
});

it("replaces the full channel list, including no channels, unless a preset enforces it", () => {
  const global = { notificationChannels: [ChannelId.make("telegram")] };
  const office = preset("Work", 1, [work], { notificationChannels: [ChannelId.make("slack")] });
  const project = { ...root, settings: { notificationChannels: [] } };
  const inner = { ...leaf, settings: { notificationChannels: "all" } } as const;

  expect(resolve(layersOf(global, zone, [], [office])).notificationChannels?.value).toEqual(["slack"]);
  expect(resolve(layersOf(global, zone, [project], [office])).notificationChannels?.value).toEqual([]);
  expect(resolve(layersOf(global, zone, [project, inner], [office])).notificationChannels?.value).toBe("all");

  const lock = { ...office, mode: "enforced" } as const;
  expect(resolve(layersOf(global, zone, [project, inner], [lock])).notificationChannels).toMatchObject({
    value: ["slack"],
    source: { enforced: true },
  });
});

it("rejects server-only settings and fractional priorities", () => {
  const valid = preset("Work", 1, [work], {});
  for (const change of [{ settings: { files: {} } }, { settings: { updates: {} } }, { priority: 1.1 }]) {
    expect(decode({ ...valid, ...change })._tag).toBe("None");
  }
});

it("takes each picker from one preset, without another place supplying its options", () => {
  const model = ModelId.make("demo/new");
  const old = {
    model: ModelId.make("demo/old"),
    effort: "high",
    speed: "fast",
    handover: "short",
    handoverOptions: { short: { count: 8 } },
    settleWhenDone: true,
    settleDoneAfterHours: 3,
  } as const;
  const defaults = preset("Defaults", 1, [everywhere], old, "enforced");
  const selected = preset("Selected", 2, [work], { model, handover: "short", settleWhenDone: false }, "enforced");
  const result = resolve(layersOf({}, zone, [], [selected, defaults]));
  expect(result.model).toMatchObject({ value: model, source: { name: "Selected" } });
  expect(result.effort).toBeUndefined();
  expect(result.speed).toBeUndefined();
  expect(result.handoverOptions.get("short")).toBeUndefined();
  expect(result.settleDoneAfterHours).toBeUndefined();
  const legacy = resolve(
    layersOf(
      old,
      { ...zone, settings: { effort: "low", handoverOptions: { short: { count: 5 } }, settleDoneAfterHours: 0 } },
      [],
    ),
  );
  const different = resolve(layersOf(old, { ...zone, settings: { model } }, []));
  expect(different.speed).toBeUndefined();
  expect(legacy.model?.value).toBe(old.model);
  expect(legacy.effort?.value).toBe("low");
  expect(legacy.speed?.value).toBe("fast");
  expect(legacy.handover?.value).toBe("short");
  expect(legacy.handoverOptions.get("short")?.value).toEqual({ count: 5 });
  expect(legacy.settleWhenDone?.value).toBe(true);
  expect(legacy.settleDoneAfterHours?.value).toBe(0);
});

it("does not accept preset options without their picker choice", () => {
  for (const settings of [
    { effort: "low" },
    { speed: "fast" },
    { handoverOptions: { brief: {} } },
    { handover: "record", handoverOptions: { brief: {} } },
    { settleDoneAfterHours: 1 },
  ]) {
    expect(decode({ ...preset("P", 1, [], {}), settings })._tag).toBe("None");
    expect(decodeChange(settings)._tag).toBe("None");
  }
});
