import { openApp } from "./app.ts";
import { typeInto } from "./draw.ts";
import { coding } from "./runningPlugin.ts";

import { PluginId } from "@loft/domain/Plugin";
import type { Settings } from "@loft/domain/Settings";
import { changedBy } from "@loft/domain/SettingsChange";
import { ZoneId } from "@loft/domain/Zone";
import { CredentialRef } from "@loft/domain/Credential";
import { ApertureRpcs } from "@loft/plugin-aperture/ApertureRpcs";
import { ServerId } from "@loft/plugin-aperture/Browser";
import { flushSync } from "react-dom";
import { beforeEach, expect, it } from "vite-plus/test";

const WORK = ZoneId.make("00000000-0000-4000-8000-0000000000aa");
const TOLD = "work allows 1 hour at most";
const server = {
  id: ServerId.make("one"),
  name: "work",
  address: "https://aperture.example",
  credential: CredentialRef.make("loft/aperture"),
  account: "Loft bot",
  place: null,
};

let everywhere: Settings = {};
let ofWork: Settings = {};
const zone = () => ({ id: WORK, name: "Work", isUsual: true, settings: ofWork });
const app = await openApp(["Tidewatch"], (loft) => {
  loft.answer("settings.get", () => everywhere);
  loft.answer("settings.change", (change) => {
    everywhere = changedBy(everywhere, change);
    return everywhere;
  });
  loft.answer("zones.list", () => [zone()]);
  loft.answer("zones.update", ({ settings = {} }) => {
    ofWork = changedBy(ofWork, settings);
    return zone();
  });
  loft.answer("policies.list", () => []);
  loft.answer("plugins.watch", () => [[{ ...coding, id: PluginId.make("aperture"), name: "Aperture" }]]);
  loft.answerFor("aperture", ApertureRpcs, {
    servers: () => [server],
    browsers: () => [],
    statuses: () => [],
    unable: () => [],
    refusedSleep: () => [TOLD],
  });
});

beforeEach(async () => {
  everywhere = { pluginOptions: { "aperture/page-size": "1440x900" } };
  ofWork = {};
  window.history.pushState(null, "", "/");
  app.server.tell("changes.watch", [["zones", "settings"]]);
  await app.until(
    "no settings or connections",
    () => document.querySelector("[role=dialog], [data-anchor=connections]") === null,
  );
});

const field = (name: string) =>
  document.querySelector<HTMLElement>(`[data-anchor=connections] [role=combobox][aria-label="${name}"]`);
const input = () => document.querySelector<HTMLInputElement>("input[name=other]");
const choose = async (name: string, choice: string) => {
  await app.press(name);
  const option = () =>
    [...document.querySelectorAll<HTMLElement>("[role=option]")].find((one) => one.textContent === choice);
  await app.until(`${choice} among the choices`, () => option() !== undefined);
  flushSync(() => {
    option()?.click();
  });
};

it("has what is said of browsers on the page of Aperture, and takes a size of one's own", async () => {
  window.history.pushState(null, "", "/connections?section=browsers");
  await app.sees("Loft bot on aperture.example");
  await app.until("the size", () => field("Page size")?.textContent === "1440 × 900");

  await choose("Page size", "Other…");
  const save = (size: string) => {
    flushSync(() => {
      const there = input();
      if (there !== null) {
        typeInto(there, size);
        there.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      }
    });
  };
  await app.until("a field for it", () => input() !== null);
  save("wide");
  await app.sees("Write the width and the height");
  save("1600 x 1000");
  await app.until("the change", () => everywhere.pluginOptions?.["aperture/page-size"] === "1600x1000");
  await app.until("the new size", () => field("Page size")?.textContent === "1600 × 1000");
  expect(input()).toBeNull();
});

it("says at the setting which Aperture does not allow it", async () => {
  everywhere = { pluginOptions: { "aperture/sleeps-after": 240 } };
  app.server.tell("changes.watch", [["settings"]]);
  window.history.pushState(null, "", "/connections?section=browsers");
  await app.sees(TOLD);
  await choose("Sleeps after", "Aperture's default");
  await app.misses(TOLD);
  expect(everywhere.pluginOptions).toEqual({ "aperture/sleeps-after": "usual" });
});

it("shows for a zone only what that says, and nothing of it on General", async () => {
  window.history.pushState(null, "", `/connections?section=browsers&place=${WORK}`);
  await app.sees("From Everywhere");
  await app.misses("Loft bot on aperture.example");
  await choose("Page size", "1920 × 1080");
  await app.until("the change", () => ofWork.pluginOptions?.["aperture/page-size"] === "1920x1080");
  expect(everywhere.pluginOptions).toEqual({ "aperture/page-size": "1440x900" });

  window.history.pushState(null, "", `/?settings=general&place=${WORK}`);
  await app.sees("Settle automatically");
  await app.misses("Page size");
});
