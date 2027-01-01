import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { PresetId } from "@loft/domain/Preset";
import { changedBy } from "@loft/domain/SettingsChange";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

let personal: Zone = { id: ZoneId.make("personal"), name: "Personal", isUsual: true, settings: {} };
const app = await openApp(["Tides"], (server) => {
  server.answer("secrets.list", () => ({ stores: [], secrets: [] }));
  server.answer("handover.ways", () => []);
  server.answer("requests.byHand", () => []);
  server.answer("policies.list", () => []);
  server.answer("plugins.watch", () => [[{ ...coding, approver: "Small model" }]]);
  server.answer("settings.get", () => ({ approver: "nobody" }));
  server.answer("zones.list", () => [
    personal,
    { id: ZoneId.make("work"), name: "Work", isUsual: false, settings: {} },
  ]);
  server.answer("zones.update", ({ settings = {} }) => {
    personal = { ...personal, settings: changedBy(personal.settings, settings) };
    return personal;
  });
});

const shown = () => document.querySelector("[role=combobox][aria-label=Approver]")?.textContent;
const instructions = () => document.querySelector("textarea[aria-label='Approver instructions']");
const choose = async (name: string) => {
  await app.press("Approver");
  const option = () =>
    [...document.querySelectorAll<HTMLElement>("[role=option]")].find((one) => one.textContent === name);
  await app.until(name, () => option() !== undefined);
  flushSync(() => {
    option()?.click();
  });
};

it("uses the nearest approver, also for its instructions, and resets to the place above", async () => {
  window.history.pushState(null, "", "/?settings=permissions&place=personal");
  await app.sees("Default level");
  expect(shown()).toBe("Off");
  expect(instructions()).toBeNull();
  await app.sees("From Everywhere");
  await choose("Small model");
  await app.until("the zone's choice", () => personal.settings.approver === coding.id && instructions() !== null);

  const projectId = "project of Tides";
  const project = encodeURIComponent(projectId);
  window.history.pushState(null, "", `/projects/${project}?projectSettings=${project}&row=part:approver`);
  await app.button("From zone Personal");
  expect(shown()).toBe("Small model");
  expect(instructions()).not.toBeNull();
  await choose("Off");
  await app.until("the project's choice", () => shown() === "Off" && instructions() === null);
  await app.press("Reset Approver");
  await app.until("the zone's approver again", () => shown() === "Small model" && instructions() !== null);
  await app.press("From zone Personal");
  await app.button("Settings of: Personal");
  await app.press("Reset Approver");
  await app.until("the default again", () => personal.settings.approver === undefined && shown() === "Off");
  expect(app.server.asked("projects.configure")).toEqual([
    { projectId, settings: { approver: "nobody" } },
    { projectId, settings: { approver: null } },
  ]);
  expect(app.server.asked("settings.change")).toEqual([]);
});

it("opens enforced approver instructions in the same section of the preset", async () => {
  personal = { ...personal, settings: { approver: coding.id } };
  app.server.answer("presets.list", () => [
    {
      id: PresetId.make("review"),
      name: "Review",
      mode: "enforced",
      priority: 3,
      holds: [{ _tag: "Zone", zoneId: personal.id }],
      settings: { approverInstructions: "Check the tests." },
    },
  ]);
  app.server.tell("changes.watch", [["zones", "presets"]]);
  window.history.pushState(null, "", "/?settings=permissions&place=personal");
  await app.sees("From preset “Review”");
  expect(instructions()?.closest("fieldset[disabled]")).toBeTruthy();
  await app.press("From preset “Review”Enforced");
  await app.button("Settings of: Review");
  expect(new URLSearchParams(window.location.search).get("settings")).toBe("permissions");
  expect(instructions()?.closest("fieldset[disabled]")).toBeNull();
});

it("finds and clears an explicit approver instruction in Changed even with the approver off", async () => {
  app.server.answer("presets.list", () => []);
  app.server.tell("changes.watch", [["presets"]]);
  personal = { ...personal, settings: { approver: "nobody", approverInstructions: "Only after a build." } };
  app.server.tell("changes.watch", [["zones"]]);
  window.history.pushState(null, "", "/?settings=permissions&place=personal");
  await app.until("the approver off", () => shown() === "Off");
  expect(instructions()).toBeNull();
  await app.press("Changed");
  await app.fill("Search settings", "after a build");
  await app.fill("Approver instructions", "");
  app.leaveField();
  await app.until("cleared", () => personal.settings.approverInstructions === undefined);
  expect(personal.settings.approver).toEqual("nobody");
});
