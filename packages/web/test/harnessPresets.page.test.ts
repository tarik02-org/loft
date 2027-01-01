import { allHere, openApp } from "./app.ts";
import { typeInto } from "./draw.ts";
import { MODEL } from "./conversations.ts";

import { EngineId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import { PresetId } from "@loft/domain/Preset";
import { changedBy } from "@loft/domain/SettingsChange";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { flushSync } from "react-dom";
import { beforeEach, expect, it } from "vite-plus/test";

let enforced: Readonly<Record<string, number>> = { pace: 2 };
const previous = { engine: EngineId.make("earlier") };
let zone: Zone = {
  id: ZoneId.make("work"),
  name: "Work",
  isUsual: true,
  settings: {
    engines: { GPT: previous },
    modelSettings: { Claude: { context: 200_000, effort: "low" }, GPT: { options: { demo: { pace: 1, crew: 4 } } } },
  },
};

const app = await openApp(["Harbour"], (server) => {
  server.answer("harnesses.kinds", () => []);
  server.answer("providers.imageModels", () => []);
  server.answer("handover.ways", () => []);
  server.answer("profiles.engines", () => [
    {
      id: MODEL.engine,
      name: "Demo",
      options: { properties: { pace: { type: "integer" }, crew: { type: "integer" } } },
    },
  ]);
  server.answer("providers.models", () => [{ ...MODEL, id: ModelId.make("demo/gpt-6") }]);
  server.answer("zones.list", () => [zone]);
  server.answer("presets.list", () => [
    {
      id: PresetId.make("speed"),
      name: "Speed",
      priority: 0,
      mode: "enforced",
      holds: [{ _tag: "Zone", zoneId: zone.id }],
      settings: { modelSettings: { GPT: { options: { demo: enforced } } } },
    },
    {
      id: PresetId.make("shipping"),
      name: "Shipping",
      priority: 1,
      mode: "enforced",
      holds: [{ _tag: "Zone", zoneId: zone.id }],
      settings: {
        engines: { GPT: { engine: MODEL.engine } },
        modelSettings: { Claude: { effort: "high" }, GPT: { effort: "medium" }, Gemini: { cache: 60 } },
      },
    },
  ]);
  server.answer("zones.update", ({ settings = {} }) => {
    zone = { ...zone, settings: changedBy(zone.settings, settings) };
    return zone;
  });
});

beforeEach(async () => {
  window.history.pushState(null, "", "/");
  await app.until("no settings", () => !app.asksSomething());
  window.history.pushState(null, "", "/?settings=models&place=work");
  await app.sees("From preset “Shipping”");
});

it("does not replace a locked harness through Add", async () => {
  await app.press("Add to Harnesses");
  await app.sees("New default");
  await app.press("Save");
  await app.sees("Enforced by preset “Shipping”");

  expect(zone.settings.engines?.["GPT"]).toEqual(previous);
  expect(app.server.asked("zones.update")).toEqual([]);
  await app.press("Cancel");
});

it("keeps local context in Changed and editable when the preset sets only reasoning", async () => {
  await app.press("Changed");
  await app.until(
    "the results",
    () => allHere("[role=option]").length > 0 || document.body.textContent.includes("No settings changed here."),
  );
  expect(allHere('[aria-label^="How it works:"]').map((one) => one.getAttribute("aria-label"))).toEqual([
    "How it works: All Claude models",
    "How it works: All GPT models",
  ]);

  const how = "How it works: All Claude models";
  expect((await app.button(how)).textContent).toBe("Context 200K");
  await app.press(how);
  await app.sees("How all Claude models work");

  const field = (name: string) =>
    allHere("label")
      .find((label) => label.textContent.startsWith(name))
      ?.querySelector<HTMLElement>("[role=combobox]");
  expect(field("Reasoning")?.textContent).toBe("High");
  expect(field("Reasoning")?.closest(":disabled")).toBeTruthy();

  flushSync(() => field("Context")?.click());
  const reset = () => allHere("[role=option]").find((one) => one.textContent === "Default");
  await app.until("the default context", () => reset() !== undefined);
  flushSync(() => reset()?.click());
  await app.press("Save");

  await app.until("context reset", () => zone.settings.modelSettings?.["Claude"]?.context === undefined);
  expect(zone.settings.modelSettings?.["Claude"]).toEqual({ effort: "low" });
  await app.until("the hidden local reasoning in Changed", () =>
    allHere(`[aria-label="${how}"]`).some((one) => one.textContent === "Change"),
  );
  expect(app.server.asked("zones.update").at(-1)?.settings).toEqual({ modelSettings: { Claude: { context: null } } });
});

const input = (name: string) => {
  const found = allHere("label")
    .find((label) => label.textContent.startsWith(name))
    ?.querySelector("input");
  if (!found) {
    throw new Error(`Missing ${name}`);
  }
  return found;
};

it("combines enforced options and reasoning from different presets without locking sibling options", async () => {
  const how = "How it works: All GPT models";
  expect((await app.button(how)).matches(":disabled")).toBe(false);
  await app.press(how);
  await app.sees("Demo options");

  expect(input("Pace").disabled).toBe(true);
  expect(input("Pace").value).toBe("2");

  const crew = input("Crew");
  expect(crew.disabled).toBe(false);
  flushSync(() => typeInto(crew, "8"));
  await app.press("Save");

  await app.until("the crew", () => zone.settings.modelSettings?.["GPT"]?.options?.["demo"]?.["crew"] === 8);
  expect(zone.settings.modelSettings?.["GPT"]).toEqual({ options: { demo: { pace: 1, crew: 8 } } });
});

it("saves only unlocked edits when the preset changes while the form is open", async () => {
  const before = zone.settings.modelSettings?.["GPT"]?.options?.["demo"];
  await app.press("How it works: All GPT models");
  await app.sees("Demo options");
  flushSync(() => typeInto(input("Crew"), "6"));

  enforced = { crew: 10 };
  app.server.tell("changes.watch", [["presets"]]);
  await app.until("the new lock", () => input("Crew").value === "10");
  expect(input("Crew").disabled).toBe(true);
  const pace = input("Pace");
  expect(pace.value).toBe("1");
  flushSync(() => typeInto(pace, "3"));
  await app.press("Save");

  await app.until("the new pace", () => zone.settings.modelSettings?.["GPT"]?.options?.["demo"]?.["pace"] === 3);
  expect(zone.settings.modelSettings?.["GPT"]?.options?.["demo"]).toEqual({ ...before, pace: 3 });
});
