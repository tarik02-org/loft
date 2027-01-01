import { typeInto } from "./draw.ts";
import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import type { Settings } from "@loft/domain/Settings";
import { changedBy } from "@loft/domain/SettingsChange";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

// What a person lets the approver do, in their own words: everywhere, and in a project.

let settings: Settings = {};
const app = await openApp(["Tides"], (server) => {
  server.answer("secrets.list", () => ({ stores: [], secrets: [] }));
  server.answer("requests.byHand", () => []);
  server.answer("policies.list", () => []);
  server.answer("plugins.watch", () => [[{ ...coding, approver: "Small model" }]]);
  server.answer("settings.get", () => settings);
  server.answer("settings.change", (change) => {
    settings = changedBy(settings, change);
    return settings;
  });
});
const PROJECT = "project of Tides";

const field = () => document.querySelector<HTMLTextAreaElement>("textarea[aria-label='Approver instructions']");
const part = () => field()?.closest("section");
const write = async (text: string) => {
  await app.until("the field", () => field() !== null);
  flushSync(() => {
    const found = field();
    if (found !== null) {
      found.focus();
      typeInto(found, text);
    }
  });
  flushSync(() => {
    field()?.blur();
  });
};

it("keeps what is written for everywhere, and nothing once it is empty", async () => {
  window.history.pushState(null, "", "/?settings=permissions");
  await write("Merge in acme");
  await app.until("it to be kept", () => settings.approverInstructions === "Merge in acme");
  // Whoever comes back finds it.
  window.history.pushState(null, "", "/");
  await app.until("no settings", () => field() === null);
  window.history.pushState(null, "", "/?settings=permissions");
  await app.until("the field with it", () => field()?.value === "Merge in acme");
  await write("");
  await app.until("it to be gone", () => settings.approverInstructions === undefined);
  expect(settings).toEqual({});
});

it("has no field where the person decides all themselves", async () => {
  await app.until("the field", () => field() !== null);
  settings = { approver: "nobody", approverInstructions: "Merge in acme" };
  app.server.tell("changes.watch", [["settings"]]);
  await app.until("no field", () => field() === null);
  settings = { approverInstructions: "Merge in acme" };
  app.server.tell("changes.watch", [["settings"]]);
  await app.until("the field again", () => field() !== null);
  expect(field()?.value).toBe("Merge in acme");
});

it("keeps those of a project apart, and says which others hold there", async () => {
  window.history.pushState(
    null,
    "",
    `/projects/${encodeURIComponent(PROJECT)}?projectSettings=${encodeURIComponent(PROJECT)}&row=part:approverInstructions`,
  );
  await app.until("the field of the project", () => field()?.value === "");
  expect(part()?.textContent).toContain("Count before those from Everywhere.");
  await write("Deploy tides at night");
  await app.until("it to be kept", () => app.server.asked("projects.configure").length === 1);
  expect(app.server.asked("projects.configure")).toEqual([
    { projectId: PROJECT, settings: { approverInstructions: "Deploy tides at night" } },
  ]);
  expect(settings).toEqual({ approverInstructions: "Merge in acme" });
});
