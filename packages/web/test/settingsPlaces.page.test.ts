import { typeInto } from "./draw.ts";
import { openApp } from "./app.ts";

import { PresetId } from "@loft/domain/Preset";
import type { Preset } from "@loft/domain/Preset";
import type { Settings } from "@loft/domain/Settings";
import { changedBy } from "@loft/domain/SettingsChange";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { flushSync } from "react-dom";
import { beforeEach, expect, it } from "vite-plus/test";

// Whose settings are shown: those that hold everywhere, or those of a zone that somebody has chosen.

const WORK = ZoneId.make("00000000-0000-4000-8000-0000000000aa");
const HOME = ZoneId.make("00000000-0000-4000-8000-0000000000bb");

let everywhere: Settings = {};
let presets: ReadonlyArray<Preset> = [];
let zones: ReadonlyArray<Zone> = [];
const zoneOf = (id: ZoneId): Zone => {
  const found = zones.find((one) => one.id === id);
  if (found === undefined) {
    throw new Error(`There is no zone ${id}`);
  }
  return found;
};

const app = await openApp(["Tidewatch"], (server) => {
  server.answer("secrets.list", () => ({ stores: [], secrets: [] }));
  server.answer("harnesses.kinds", () => []);
  server.answer("providers.imageModels", () => []);
  server.answer("handover.ways", () => []);
  server.answer("presets.list", () => presets);
  server.answer("settings.get", () => everywhere);
  server.answer("settings.change", (change) => {
    everywhere = changedBy(everywhere, change);
    return everywhere;
  });
  server.answer("zones.list", () => zones);
  server.answer("zones.create", ({ newId, ...zone }) => {
    const made = { ...zone, isUsual: false, id: ZoneId.make(newId ?? "new") };
    zones = [...zones, made];
    return made;
  });
  server.answer("zones.update", ({ zoneId, name, isUsual, settings = {} }) => {
    if (isUsual === true) {
      zones = zones.map((one) => Object.assign({}, one, { isUsual: one.id === zoneId }));
    }
    const before = zoneOf(zoneId);
    const after: Zone = {
      ...before,
      name: name ?? before.name,
      settings: changedBy(before.settings, settings),
    };
    zones = zones.map((one) => (one.id === zoneId ? after : one));
    return after;
  });
  server.answer("policies.list", () => []);
});

const find = (selector: string, name: string) =>
  [...document.querySelectorAll<HTMLElement>(`[role=dialog] :is(${selector})`)].find(
    (one) => (one.getAttribute("aria-label") ?? one.textContent) === name,
  );
/** Whose settings the page says that it shows. */
const shownFor = () => document.querySelector("[aria-label^='Settings of: ']")?.getAttribute("aria-label")?.slice(13);
const isShownFor = (name: string) => app.until(`the settings of ${name}`, () => shownFor() === name);
const choose = async (name: string) => {
  await app.press(`Settings of: ${shownFor()}`);
  const item = () =>
    [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")].find((one) => one.textContent === name);
  await app.until(`${name} among the places`, () => item() !== undefined);
  flushSync(() => {
    item()?.click();
  });
  await isShownFor(name);
};
const flip = async (name: string) => {
  await app.until(name, () => find("[role=switch]", name) !== undefined);
  flushSync(() => {
    find("[role=switch]", name)?.click();
  });
};
const waitField = () => document.querySelector<HTMLInputElement>("input[name=wait]");
const nameField = () => document.querySelector<HTMLInputElement>("input[name=name]");
const isOn = (name: string) => find("[role=switch]", name)?.getAttribute("aria-checked") === "true";
const address = () => new URLSearchParams(window.location.search);

const focused = () => document.activeElement?.getAttribute("aria-label");
beforeEach(async () => {
  presets = [];
  everywhere = { isQuiet: true };
  zones = [
    { id: WORK, name: "Work", isUsual: true, settings: {} },
    { id: HOME, name: "Home", isUsual: false, settings: {} },
  ];
  window.history.pushState(null, "", "/");
  app.server.tell("changes.watch", [["zones", "settings", "presets"]]);
  await app.until("no settings", () => document.querySelector("[role=dialog]") === null);
});

it("locks the enforced choice live and restores the local choice after detaching", async () => {
  window.history.pushState(null, "", `/?settings=general&place=${WORK}`);
  await isShownFor("Work");
  await flip("Muted");
  await app.until("the local choice", () => zoneOf(WORK).settings.isQuiet === false);

  const preset: Preset = {
    id: PresetId.make("quiet"),
    name: "Prod safety",
    priority: 5,
    mode: "enforced",
    settings: { isQuiet: true },
    holds: [{ _tag: "Zone", zoneId: WORK }],
  };
  presets = [preset];
  app.server.tell("changes.watch", [["presets"]]);
  await app.sees("From preset “Prod safety”");
  await app.sees("Enforced");
  expect(isOn("Muted")).toBe(true);
  expect(find("[role=switch]", "Muted")?.closest("fieldset[disabled]")).toBeTruthy();
  expect(find("button", "Reset Muted")).toBeUndefined();
  expect(zoneOf(WORK).settings.isQuiet).toBe(false);

  presets = [{ ...preset, holds: [] }];
  app.server.tell("changes.watch", [["presets"]]);
  await app.until("the stored choice", () => !isOn("Muted") && find("button", "Reset Muted") !== undefined);
});

it("begins in the search, but for who came for one thing", async () => {
  window.history.pushState(null, "", "/?settings=general");
  await app.until("the search", () => focused() === "Search settings");
  window.history.pushState(null, "", "/");
  await app.until("no settings", () => document.querySelector("[role=dialog]") === null);
  window.history.pushState(null, "", "/?settings=general&row=quiet");
  await app.until("the settings", () => focused() === "Settings");
  expect(address().get("row")).toBe("quiet");
});

it("shows and changes what a zone says, and says where all else is from", async () => {
  window.history.pushState(null, "", "/?settings=general");
  await isShownFor("Everywhere");
  await choose("Work");
  expect(address().get("place")).toBe(WORK);
  await app.sees("From Everywhere");
  expect(isOn("Muted")).toBe(true);

  await flip("Muted");
  await app.until("the change", () => zoneOf(WORK).settings.isQuiet === false);
  expect(everywhere).toEqual({ isQuiet: true });

  await app.press("Reset Muted");
  await app.until("the reset", () => zoneOf(WORK).settings.isQuiet === undefined);
  await app.until("what is said above", () => isOn("Muted"));

  await app.press("From Everywhere");
  await isShownFor("Everywhere");
  expect(address().get("place")).toBeNull();
});

it("goes with the place from page to page, and leads to what is the same in all", async () => {
  window.history.pushState(null, "", `/?settings=permissions&place=${WORK}`);
  await isShownFor("Work");
  await app.sees("Default level");
  await app.misses("Each thread has one.");
  expect(address().get("place")).toBe(WORK);
  await app.press("Levels");
  await isShownFor("Everywhere");
  await app.sees("Each thread has one.");
  expect(address().get("settings")).toBe("permissions");

  window.history.pushState(null, "", `/?settings=models&place=${WORK}`);
  await isShownFor("Work");
  await app.press("Profiles");
  await isShownFor("Everywhere");
});

it("leads from the list of zones to its settings", async () => {
  window.history.pushState(null, "", "/?settings=zones");
  await app.press("Work");
  await isShownFor("Work");
  expect(address().get("settings")).toBe("general");
});

it("goes to the settings of a zone that was just made", async () => {
  window.history.pushState(null, "", "/?settings=zones");
  await app.press("Add to Zones");
  await app.until("a field for the name", () => nameField() !== null);
  flushSync(() => {
    const field = nameField();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, "Errands");
    field?.dispatchEvent(new Event("input", { bubbles: true }));
    field?.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await isShownFor("Errands");
  expect(zones.find((zone) => zone.name === "Errands")).toMatchObject({ settings: {} });
});

it("keeps what another page has said of the same zone meanwhile", async () => {
  window.history.pushState(null, "", `/?settings=general&place=${HOME}`);
  await isShownFor("Home");
  // The page does not know of it yet.
  zones = [{ ...zoneOf(HOME), settings: { settleAfterDays: 3 } }];
  await flip("Muted");
  await app.until("the change", () => zoneOf(HOME).settings.isQuiet === false);
  expect(zoneOf(HOME).settings).toEqual({ isQuiet: false, settleAfterDays: 3 });
});

it("says which zone new projects are in, lets another one be that, and keeps it from being removed", async () => {
  window.history.pushState(null, "", "/?settings=zones");
  const entries = async (name: string) => {
    await app.press(`More for ${name}`);
    await app.until("its menu", () => document.querySelector("[role=menuitem]") !== null);
    return [...document.querySelectorAll("[role=menuitem]")].map(({ textContent }) => textContent);
  };
  await app.sees("New projects");
  expect(await entries("Home")).toEqual(expect.arrayContaining(["Use for new projects", "Remove…"]));
  await app.press("Use for new projects");
  await app.until("the other one", () => zoneOf(HOME).isUsual);
  expect(zoneOf(WORK).isUsual).toBe(false);
  // The page lists them in this order.
  await app.until("the mark at the other one", () =>
    /Home.*New projects/.test(document.querySelector("[role=dialog]")?.textContent ?? ""),
  );
  await app.until("no menu", () => document.querySelector("[role=menuitem]") === null);
  const usual = await entries("Home");
  expect(usual).not.toContain("Use for new projects");
  expect(usual).not.toContain("Remove…");
});

it("has one choice for when a project settles whose work is done, never too, and gives it back", async () => {
  zones = [zoneOf(WORK), { ...zoneOf(HOME), settings: { settleWhenDone: false } }];
  window.history.pushState(null, "", "/?settings=zones");
  await app.until("the zones", () => address().get("settings") === "zones");
  app.server.tell("changes.watch", [["zones"]]);
  window.history.pushState(null, "", `/?settings=general&place=${HOME}`);
  await isShownFor("Home");
  const name = "Settle when the work is done";
  const field = () => find("[role=combobox]", name);
  // As somebody has said it when it could only be turned off.
  await app.until("what was said before", () => field()?.textContent === "Never");
  const take = async (choice: string) => {
    await app.press(name);
    const option = () =>
      [...document.querySelectorAll<HTMLElement>("[role=option]")].find((one) => one.textContent === choice);
    await app.until(choice, () => option() !== undefined);
    flushSync(() => {
      option()?.click();
    });
    if (choice !== "Custom…") {
      await app.until(`${choice} in the field`, () => field()?.textContent === choice);
    }
  };
  await take("Custom…");
  await app.until("the wait", () => waitField() !== null);
  flushSync(() => {
    const input = waitField();
    if (input !== null) {
      typeInto(input, "3");
      input.form?.requestSubmit();
    }
  });
  await app.until(
    "three minutes",
    () => field()?.textContent === "After 3 min" && zoneOf(HOME).settings.settleDoneAfterHours === 3 / 60,
  );
  expect(zoneOf(HOME).settings).toEqual({ settleWhenDone: true, settleDoneAfterHours: 3 / 60 });
  await take("At once");
  await app.until("it to be kept", () => zoneOf(HOME).settings.settleDoneAfterHours === 0);
  expect(zoneOf(HOME).settings).toEqual({ settleWhenDone: true, settleDoneAfterHours: 0 });
  await take("Never");
  await app.until("that to be kept", () => zoneOf(HOME).settings.settleWhenDone === false);
  expect(zoneOf(HOME).settings).toEqual({ settleWhenDone: false });
});

const found = () => [...document.querySelectorAll("[role=option]")].map((one) => one.textContent);

it("follows a lock into the preset, and filters to its explicit choices, not those of the zone", async () => {
  presets = [
    {
      id: PresetId.make("quiet"),
      name: "Safety",
      priority: 1,
      mode: "enforced",
      settings: { isQuiet: false, notifications: { names: false } },
      holds: [{ _tag: "Zone", zoneId: WORK }],
    },
  ];
  app.server.tell("changes.watch", [["presets"]]);
  window.history.pushState(null, "", `/?settings=general&place=${WORK}`);
  await app.press("From preset “Safety”Enforced");
  await isShownFor("Safety");
  expect(address().get("place")).toBe("preset:quiet");
  await app.press("Changed");
  await app.until("two changed pages", () => found().length === 2);
  expect(found()).toEqual(["General1", "Notifications1"]);
  expect(find("button", "Reset Muted")).toBeDefined();
  expect(waitField()).toBeNull();
  await app.fill("Search settings", "Notifications Thread title");
  await app.until("the changed notification by page name", () => found().join() === "Notifications1");
  await app.fill("Search settings", "General Muted");
  await app.until("one matching change", () => found().join() === "General1");
  await app.fill("Search settings", "Thread title");
  await app.until("by row name", () => found().join() === "Notifications1");
  await app.press("Clear search");
  await choose("Work");
  await app.sees("No settings changed here.");
  expect(found()).toEqual([]);
  await app.press("Changed");
  await app.sees("From preset “Safety”");
});

it("keeps explicit local settings in Changed while a preset locks them, without counting its other values", async () => {
  zones = [{ ...zoneOf(WORK), settings: { isQuiet: false, failover: { delaySeconds: 0 } } }];
  presets = [
    {
      id: PresetId.make("quiet"),
      name: "Safety",
      priority: 1,
      mode: "enforced",
      settings: {
        isQuiet: true,
        failover: { delaySeconds: 10, allowHarnessSwitch: false },
        notifications: { names: false },
      },
      holds: [{ _tag: "Zone", zoneId: WORK }],
    },
  ];
  app.server.tell("changes.watch", [["zones", "presets"]]);
  window.history.pushState(null, "", `/?settings=general&place=${WORK}`);
  await app.sees("From preset “Safety”");
  await app.press("Changed");
  await app.until("only the two locked local settings", () => found().length === 2);
  expect(found()).toEqual(["General1", "Models1"]);
  expect(find("[role=switch]", "Muted")?.closest("fieldset[disabled]")).toBeTruthy();
  expect(find("button", "Reset Muted")).toBeUndefined();
  expect(find("[role=switch]", "Allow a different harness")).toBeUndefined();
  expect(zoneOf(WORK).settings).toEqual({ isQuiet: false, failover: { delaySeconds: 0 } });
});
