import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";
import { editableZones, preset } from "./settingsServer.ts";

import { MEMORY, DREAM } from "@loft/plugin-memory/Memory";
import { ModelId } from "@loft/domain/Model";
import { refOf } from "@loft/domain/Equipment";
import { ALL_ZONES } from "@loft/domain/Zones";
import { PresetId } from "@loft/domain/Preset";
import type { Preset } from "@loft/domain/Preset";
import { changedBy } from "@loft/domain/SettingsChange";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

const zones = editableZones();
const work = () => zones.get("work");
const original = preset(
  { isQuiet: true, pluginOptions: { "offline/option": "keep" }, plugins: { coding: false } },
  { name: "Shipping", mode: "default", priority: 2, holds: [{ _tag: "Zone", zoneId: work().id }] },
);
let presets: ReadonlyArray<Preset> = [
  original,
  { ...original, id: PresetId.make("test"), name: "Test", priority: 3, settings: { notifications: { names: false } } },
];

const app = await openApp(["Tides"], (server) => {
  server.answer("equipment.list", () => [
    {
      ref: refOf("env", "Workshop"),
      title: "Workshop",
      kindName: "Environment",
      about: "",
      zones: ALL_ZONES,
      problem: null,
      usual: null,
      place: { page: "environments", row: "Workshop" },
      canBeMain: false,
      canRename: true,
      isTemporary: false,
    },
  ]);
  server.answer("handover.ways", () => []);
  server.answer("providers.imageModels", () => []);
  server.answer("plugins.watch", () => [
    [
      { ...coding, isByPlace: true, approver: "Small model" },
      { ...coding, id: MEMORY, name: "Memory", isByPlace: true },
    ],
  ]);
  zones.answer(server);
  server.answer("notifications.devices", () => []);
  server.answer("notifications.key", () => "key");
  server.answer("notifications.channels", () => []);
  server.answer("presets.list", () => presets.toSorted((one, other) => other.priority - one.priority));
  server.answer("presets.create", ({ newId, ...wanted }) => {
    const made = { id: PresetId.make(newId ?? "new"), ...wanted };
    presets = [...presets, made];
    return made;
  });
  server.answer("presets.update", ({ presetId, ...wanted }) => {
    const changed = { id: presetId, ...wanted, settings: presets.find(({ id }) => id === presetId)?.settings ?? {} };
    presets = presets.map((one) => (one.id === presetId ? changed : one));
    return changed;
  });
  server.answer("presets.configure", ({ presetId, settings }) => {
    const before = presets.find(({ id }) => id === presetId);
    if (before === undefined) {
      throw new Error("Missing preset");
    }
    const changed = { ...before, settings: changedBy(before.settings, settings) };
    presets = presets.map((one) => (one.id === presetId ? changed : one));
    return changed;
  });
  server.answer("presets.remove", ({ presetId }) => {
    presets = presets.filter((one) => one.id !== presetId);
  });
});

const pick = async (name: string) => {
  const option = () =>
    [...document.querySelectorAll<HTMLElement>("[role=option]")].find((one) => one.textContent === name);
  await app.until(name, () => option() !== undefined);
  flushSync(() => {
    option()?.click();
  });
};

const flip = async (name: string) => {
  const field = () => document.querySelector<HTMLElement>(`[role=switch][aria-label="${name}"]`);
  await app.until(name, () => field() !== null);
  flushSync(() => {
    field()?.click();
  });
};

const follow = async (label: string) => {
  const link = () => [...document.querySelectorAll<HTMLElement>("nav a")].find((one) => one.textContent === label);
  await app.until(label, () => link() !== undefined);
  flushSync(() => link()?.click());
};

it("attaches one enforced preset to a zone and a project and only saves the settings chosen", async () => {
  window.history.pushState(null, "", "/?settings=general");
  await app.press("Settings of: Everywhere");
  await app.press("New preset…");
  await app.fill("Name", "Quiet hours");
  await app.fill("Description", "No interruptions");
  await app.fill("Priority", "1");
  await app.press("Enforced");
  await app.press("Zones");
  await pick("Personal");
  await app.press("Zones");
  await app.press("Add a project");
  await app.fill("Search projects", "Tid");
  await app.until(
    "the project picker",
    () => document.querySelector("[data-slot=popover-popup][data-open]:not([data-starting-style])") !== null,
  );
  await pick("Tides");
  await app.button("Without Tides");

  expect(app.server.asked("presets.create")).toEqual([]);
  await app.press("Save");
  await app.button("Settings of: Quiet hours");
  expect([...document.querySelectorAll("nav[aria-label=Settings] a")].map((one) => one.textContent)).toEqual([
    "General",
    "Glance",
    "Thread view",
    "Panels",
    "Notifications",
    "Models",
    "Permissions",
    "All plugins",
  ]);
  await flip("Muted");
  await app.press("Add to Repositories");
  await app.fill("Address", "https://github.com/acme/tides");
  await app.press("Add");
  await app.sees("acme/tides");

  await app.until("the equipment", () => document.querySelector('[aria-label="For agents: Workshop"]') !== null);
  expect(document.querySelector('[aria-label="More for Workshop"]')).toBeNull();
  await app.fill("Instructions", "Leave a note.");
  app.leaveField();
  await follow("Thread view");
  await app.press("Calm");
  await follow("Notifications");
  await flip("Thread title");
  await follow("All plugins");
  await flip("Coding for agents");
  await follow("Permissions");
  await app.press("Approver");
  await pick("Off");
  await app.until("the approver was saved", () => presets.some((one) => one.settings.approver === "nobody"));
  expect(presets.find(({ name }) => name === "Quiet hours")).toMatchObject({
    description: "No interruptions",
    priority: 1,
    mode: "enforced",
    holds: [
      { _tag: "Zone", zoneId: "personal" },
      { _tag: "Project", projectId: "project of Tides" },
    ],
  });
  expect(presets.find(({ name }) => name === "Quiet hours")?.settings).toEqual({
    isQuiet: true,
    repositories: ["https://github.com/acme/tides"],
    view: { look: "calm" },
    instructions: "Leave a note.",
    notifications: { names: false },
    plugins: { coding: false },
    approver: "nobody",
  });
  expect(app.server.asked("settings.change")).toEqual([]);
});

const first = () => document.querySelector("[data-page=presets] [data-setting]")?.getAttribute("data-setting");

it("reorders a preset by priority, resets one field without losing others, and deletes only after confirmation", async () => {
  window.history.pushState(null, "", "/?settings=presets");
  await app.button("Shipping");
  expect(first()).toBe("test");
  await app.press("Shipping");
  await app.press("Reset Muted");
  await app.press("Edit…");
  await app.fill("Priority", "4");
  await app.press("Save");
  await app.until("Shipping first", () => presets.find((one) => one.id === original.id)?.priority === 4);
  expect(presets.find(({ id }) => id === original.id)).toEqual({
    ...original,
    priority: 4,
    settings: { pluginOptions: { "offline/option": "keep" }, plugins: { coding: false } },
  });

  await app.press("Delete…");
  await app.button("Delete");
  expect(presets).toContainEqual(expect.objectContaining({ id: original.id }));
  await app.press("Delete");
  await app.button("Add to Presets");
  expect(presets.some(({ id }) => id === original.id)).toBe(false);
});

const showsTitle = () =>
  document.querySelector("[role=switch][aria-label='Thread title']")?.getAttribute("aria-checked");

it("uses a preset for a zone’s notifications unless the zone chooses otherwise", async () => {
  window.history.pushState(null, "", "/?settings=notifications&place=work");
  await app.sees("From preset “Test”");
  expect(showsTitle()).toBe("false");

  await flip("Thread title");
  await app.until("the zone’s own choice", () => work().settings.notifications?.names === true);
  await app.press("Reset Thread title");
  await app.until("the preset again", () => work().settings.notifications === undefined && showsTitle() === "false");
});

it("opens a project’s task model lock in the Models part of the selected preset", async () => {
  presets = [preset({ smallModel: ModelId.make("acme/fast") }, { id: "tasks", name: "Small tasks", priority: 2 })];
  app.server.tell("changes.watch", [["presets"]]);
  const project = encodeURIComponent("project of Tides");
  window.history.pushState(null, "", `/projects/${project}?projectSettings=${project}&projectPage=agents`);
  await app.press("From preset “Small tasks”Enforced");
  await app.button("Settings of: Small tasks");
  await app.button("Reset Default");
  expect(new URLSearchParams(window.location.search).get("settings")).toBe("tasks");
  expect(document.querySelector("[data-page=models]")).not.toBeNull();
});

it("lets Changed reset the saved task model of a disabled plugin", async () => {
  zones.replace({
    ...work(),
    settings: { plugins: { [MEMORY]: false }, pluginOptions: { [DREAM.name]: ModelId.make("demo/echo") } },
  });
  app.server.tell("changes.watch", [["zones"]]);
  window.history.pushState(null, "", "/?settings=models&place=work");
  await app.button("Settings of: Work");
  await app.press("Changed");
  await app.press("Reset Memory");
  await app.until("the task model to be reset", () => work().settings.pluginOptions === undefined);
  expect(work().settings.plugins).toEqual({ [MEMORY]: false });
});
