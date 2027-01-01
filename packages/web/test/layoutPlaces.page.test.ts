import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { PresetId } from "@loft/domain/Preset";
import type { GlobalSettings } from "@loft/domain/Settings";
import { changedBy } from "@loft/domain/SettingsChange";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

let everywhere: GlobalSettings = {
  view: { look: "full" },
  plugins: { coding: true },
  panels: { isQuiet: true, kinds: { files: { area: "main" } } },
  glance: { order: [], hidden: ["cost"] },
};
let personal: Zone = { id: ZoneId.make("personal"), name: "Personal", isUsual: true, settings: {} };
const app = await openApp(["Pier"], (server) => {
  server.answer("plugins.watch", () => [[{ ...coding, isByPlace: true }]]);
  server.answer("settings.get", () => everywhere);
  server.answer("settings.change", (change) => {
    everywhere = changedBy(everywhere, change);
  });
  server.answer("zones.list", () => [
    personal,
    { id: ZoneId.make("work"), name: "Work", isUsual: false, settings: {} },
  ]);
  server.answer("zones.update", ({ settings = {} }) => {
    personal = { ...personal, settings: changedBy(personal.settings, settings) };
    return personal;
  });
});

const projectId = "project of Pier";
const project = encodeURIComponent(projectId);
const inZone = (page: string) => window.history.pushState(null, "", `/?settings=${page}&place=personal`);
const inProject = (page: string) =>
  window.history.pushState(null, "", `/projects/${project}?projectSettings=${project}&projectPage=${page}`);
const flip = async (name: string, expected: boolean) => {
  const field = () => document.querySelector<HTMLElement>(`[role=dialog] [role=switch][aria-label="${name}"]`);
  await app.until(name, () => field()?.getAttribute("aria-checked") === String(expected));
  flushSync(() => field()?.click());
};

it("selects Normal over Full, and resets a project to the zone's view", async () => {
  inZone("view");
  await app.button("Settings of: Personal");
  await app.button("From Everywhere");
  await app.press("Normal");
  await app.until("the zone's explicit look", () => personal.settings.view?.look === "normal");
  inProject("view");
  await app.button("From zone Personal");
  expect(document.querySelector('[aria-label="Settings of: Everywhere"]')).toBeNull();
  expect((await app.button("Normal")).getAttribute("aria-pressed")).toBe("true");
  await app.press("Calm");
  await app.press("Reset View");
  await app.press("From zone Personal");
  await app.press("Reset View");
  await app.until("the global look", () => personal.settings.view === undefined);
  expect(everywhere.view).toEqual({ look: "full" });
  expect(app.server.asked("projects.configure").slice(-2)).toEqual([
    { projectId, settings: { view: { look: "calm" } } },
    { projectId, settings: { view: null } },
  ]);
});

it("does not offer to reset an inherited panel kind or arrangement", async () => {
  inProject("panels");
  await app.button("From Everywhere");
  expect(document.querySelector('[aria-label="Reset Files"]')).toBeNull();
  inProject("appearance");
  await app.button("From Everywhere");
  await app.button("Use default layout");
  expect([...document.querySelectorAll("[role=dialog] button")].some((button) => button.textContent === "Reset")).toBe(
    false,
  );
});

it.each([
  ["plugins", "Coding for agents", "plugins", "Coding for agents", true],
  ["panels", "Open automatically", "panels", "Panels", false],
  ["appearance", "Show Cost", "glance", "Glance", false],
] as const)("changes and resets %s without writing to Everywhere", async (page, name, key, title, checked) => {
  inZone(page);
  await app.button("Settings of: Personal");
  await flip(name, checked);
  await app.until("saved in the zone", () => personal.settings[key] !== undefined);
  inProject(page);
  await app.button("From zone Personal");
  const before = app.server.asked("projects.configure").length;
  await flip(name, !checked);
  await app.until("the project override", () => app.server.asked("projects.configure").length === before + 1);
  expect(app.server.asked("projects.configure").at(-1)?.settings[key]).toBeDefined();
  await app.press(`Reset ${title}`);
  await app.until("reset in project", () => app.server.asked("projects.configure").length === before + 2);
  expect(app.server.asked("projects.configure").at(-1)?.settings[key]).toEqual(
    key === "plugins" ? { coding: null } : null,
  );
  await app.press("From zone Personal");
  await app.button("Settings of: Personal");
  await app.press(`Reset ${title}`);
  await app.until("back to Everywhere", () => personal.settings[key] === undefined);
  expect(app.server.asked("plugins.turn")).toEqual([]);
  expect(app.server.asked("settings.change")).toEqual([]);
});

it("disables a plugin for agents everywhere without stopping the plugin", async () => {
  window.history.pushState(null, "", "/?settings=plugins");
  await app.button("Settings of: Everywhere");
  await flip("Coding for agents", true);
  await app.until("the global choice", () => everywhere.plugins?.["coding"] === false);
  expect(app.server.asked("plugins.turn")).toEqual([]);
});

it("can choose Normal and the usual blocks over defaults attached to Everywhere", async () => {
  everywhere = {};
  app.server.answer("presets.list", () => [
    {
      id: PresetId.make("office"),
      name: "Office",
      mode: "default",
      priority: 1,
      holds: [{ _tag: "Everywhere" }],
      settings: { view: { look: "full" }, glance: { order: [], hidden: ["cost"] } },
    },
  ]);
  app.server.tell("changes.watch", [["settings", "presets"]]);
  window.history.pushState(null, "", "/?settings=view");
  await app.button("From preset “Office”");
  await app.press("Normal");
  await app.until("explicit Normal", () => everywhere.view?.look === "normal");
  window.history.pushState(null, "", "/?settings=appearance");
  await app.press("Use default layout");
  await app.until("explicit layout", () => everywhere.glance?.hidden.length === 0);
  expect(everywhere).toEqual({ view: { look: "normal" }, glance: { order: [], hidden: [] } });
});

const found = () =>
  [...document.querySelectorAll("nav[aria-label=Settings] [role=option]")].map((one) => one.textContent);

it("lists just the project’s own view and an explicit off switch, then drops the page on reset", async () => {
  inProject("view");
  await app.press("Calm");
  await app.button("Reset View");
  inProject("plugins");
  await flip("Coding for agents", true);
  await app.button("Reset Coding for agents");
  await app.press("Changed");
  await app.until("the two project changes", () => found().length === 2);
  expect(found()).toEqual(["Plugins1", "Thread view1"]);
  await app.press("Reset Coding for agents");
  await app.until("just the view", () => found().length === 1);
  await app.press("Reset View");
  await app.button("Show all settings");
  expect(found()).toEqual([]);
});
