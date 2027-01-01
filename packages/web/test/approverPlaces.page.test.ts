import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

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
