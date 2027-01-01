import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";
import { coding } from "./runningPlugin.ts";

import { PresetId } from "@loft/domain/Preset";
import type { PluginInfo } from "@loft/domain/Plugin";
import { PluginId } from "@loft/domain/Plugin";
import { RELEASES } from "@loft/plugin-microsandbox/Runtime";
import { beforeAll, expect, it } from "vite-plus/test";

const info: PluginInfo = {
  ...coding,
  id: PluginId.make("microsandbox"),
  name: "microsandbox",
  description: "Makes environments.",
};
const NAME = "microsandbox/releases";

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["garden"], (server) => {
    server.answer("plugins.watch", () => [[info, coding]]);
    server.answer("plugins.turn", () => undefined);
    server.answer("settings.change", () => undefined);
  });
  await app.open("garden");
});
const go = (search: string) => {
  window.history.pushState(null, "", `/threads/garden?${search}`);
};

/** The pages that the list has in the group of plugins. */
const listed = () =>
  [...document.querySelectorAll('nav[aria-label="Settings"] [role=group][aria-label="Plugins"] a')].map(
    (one) => one.textContent,
  );
const title = () => document.querySelector("[role=dialog] header h2")?.textContent;
const turner = (name: string) => document.querySelector(`[role=dialog] [role=switch][aria-label="${name}"]`);
const field = () => document.querySelector<HTMLInputElement>(`[role=dialog] input[name="${NAME}"]`);
/** Writes an address, and leaves the field. */
const say = (address: string) => {
  const input = field();
  if (input !== null) {
    input.focus();
    typeInto(input, address);
    input.blur();
  }
};

it("lists the plugins that have something to set, and leads from all of them to the page of each", async () => {
  go("settings=plugins");
  await app.until("the pages", () => listed().length === 2);
  expect(listed()).toEqual(["All plugins", "microsandbox"]);
  await app.press("Coding");
  await app.until("the page of Coding", () => title() === "Coding");
  expect(turner("Coding")).not.toBeNull();
  // What it has by its purpose is where it was.
  expect(listed()).toEqual(["All plugins", "microsandbox"]);
});

it("sets where a plugin downloads from, only as a whole address", async () => {
  go("settings=plugins&row=microsandbox");
  await app.until("the field", () => field() !== null);
  expect(title()).toBe("microsandbox");
  expect(field()?.placeholder).toBe(RELEASES);
  say("ftp://mirror.example.com");
  await app.until("a word on the address", () => document.body.textContent.includes("Enter a full address"));
  expect(app.server.asked("settings.change")).toEqual([]);
  say("https://mirror.example.com/microsandbox");
  await app.until("it to be saved", () => app.server.asked("settings.change").length === 1);
  expect(app.server.asked("settings.change")).toEqual([
    { pluginOptions: { [NAME]: "https://mirror.example.com/microsandbox" } },
  ]);
});

it("shows a plugin address enforced by a preset instead of editing the hidden local one", async () => {
  go("settings=plugins&row=microsandbox");
  await app.until("the field", () => field() !== null);
  const url = "https://office.example/releases";
  app.server.answer("presets.list", () => [
    {
      id: PresetId.make("one"),
      name: "Office",
      mode: "enforced",
      priority: 1,
      holds: [{ _tag: "Everywhere" }],
      settings: { pluginOptions: { [NAME]: url } },
    },
  ]);
  app.server.tell("changes.watch", [["presets"]]);
  await app.until("the enforced URL", () => field()?.value === url);
  expect(field()?.closest("fieldset[disabled]")).toBeTruthy();
});

it("keeps the page of a plugin that is turned off, with its switch, and lists it no more", async () => {
  go("settings=plugins&row=microsandbox");
  await app.until("the page", () => title() === "microsandbox" && listed().length === 2);
  app.server.tell("plugins.watch", [[{ ...info, state: { _tag: "Off" } }, coding]]);
  await app.until("the list without it", () => listed().length === 1);
  expect(title()).toBe("microsandbox");
  expect(turner("microsandbox")?.getAttribute("aria-checked")).toBe("false");
  app.server.tell("plugins.watch", [[coding]]);
  await app.until("all plugins, as it is gone", () => title() === "All plugins");
});

const more = () => document.querySelector('[role=dialog] [aria-label="More for Coding"]');
it("has a menu on the page of a plugin only where there is something in it", async () => {
  go("settings=plugins&row=coding");
  await app.until("the page", () => title() === "Coding");
  expect(more()).toBeNull();
  // It was added by hand, so it can be removed.
  app.server.tell("plugins.watch", [[{ ...coding, version: "1.0.0" }]]);
  await app.until("its menu", () => more() !== null);
});
