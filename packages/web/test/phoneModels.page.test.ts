import { PHONE, sizePage } from "./page.ts";
import { allHere, oneHere, openApp } from "./app.ts";

import { TokenId } from "@loft/domain/Auth";
import { EngineId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import type { Model } from "@loft/domain/Model";
import { ThreadId } from "@loft/domain/Thread";
import { beforeAll, expect, it } from "vite-plus/test";

import { answerAccesses, T3 } from "./accesses.ts";
import { MODEL } from "./conversations.ts";

// The models as a phone has them, and what is chosen beside them.

const maker = (name: string, more: Partial<Model> = {}): Model => ({
  ...MODEL,
  id: ModelId.make(`house/${name.toLowerCase()}`),
  name,
  vendor: "House",
  provider: "house",
  ...more,
});

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  sizePage(PHONE);
  app = await openApp(["tides", "for a program", "off with it"], (server) => {
    answerAccesses(server);
    const other = EngineId.make("other");
    server.answer("profiles.engines", () => [
      { id: MODEL.engine, name: "Demo", options: {} },
      { id: other, name: "Other", options: {} },
    ]);
    server.answer("providers.models", () => [
      MODEL,
      maker("Sonar", {
        efforts: ["low", "high"],
        defaultEffort: "low",
        speeds: ["normal", "fast"],
      }),
      maker("Sonar (Thinking)", { id: ModelId.make("house/alias"), made: "vendor/sonar", engine: other }),
      maker("Beacon", { superseded: true, lifetimes: [5, 60] }),
      maker("Foghorn"),
    ]);
    server.answer("settings.get", () => ({
      restrictions: [{ models: "house/foghorn", rule: "never", by: { provider: "house" } }],
    }));
  });
  await app.touch("tides");
  await app.comesTo("tides");
});

const sheet = () => document.querySelector("[role=dialog]");
const sees = (text: string) => app.until(text, () => sheet()?.textContent.includes(text) === true);
const lastUpdate = () => app.server.asked("threads.update").at(-1);

const speeds = () => allHere("[role=menuitemradio]");

it("has the models of each maker, and goes on to how the chosen one works", async () => {
  await app.touch("Model: Echo, permission level Standard");
  // Nobody has a star yet, and nobody is told so.
  await app.touch("Favorites");
  await app.until("the models", () => sheet()?.querySelector("h2")?.textContent === "Models");
  await app.touch("House");
  await sees("Sonar");
  // Among the others, and not behind a button.
  await sees("BeaconOlder");
  expect(sheet()?.textContent).not.toContain("Foghorn");
  await app.touch("Sonar via Demo");
  await app.until("the model", () => lastUpdate()?.model === "house/sonar");
  expect(sheet()).not.toBeNull();
  await app.touch("Add Sonar to favorites");
  await app.touch("Favorites");
  await app.until("one favorite", () => !(sheet()?.textContent.includes("Beacon") ?? true));
  await sees("Sonar");
  expect(sheet()?.querySelector("h2")?.textContent).toBe("Favorites");
});

it("shows only the speeds the model supports and keeps the choice under the message", async () => {
  await app.touch("Speed: Normal");
  await app.until("the speeds", () => speeds().length > 0);
  expect(speeds()).toHaveLength(2);
  speeds()
    .find(({ textContent }) => textContent === "Fast")
    ?.click();
  await app.until("the speed", () => lastUpdate()?.speed === "fast");
  await sees("SpeedFast");
  expect(oneHere("main [data-model]")?.getAttribute("aria-label")).toContain("Sonar via Demo, Low reasoning");
  expect(oneHere('main [data-model][aria-label*="Fast"]')).not.toBeNull();
});

it("finds a model of any maker, and says who forbids one", async () => {
  await app.fill("Search models", "fog");
  await sees("Not allowed here by the general settings");
  const forbidden = [...(sheet()?.querySelectorAll("li button") ?? [])];
  expect(forbidden.map((one) => [one.textContent.includes("Foghorn"), one.hasAttribute("disabled")])).toEqual([
    [true, true],
  ]);
  await app.fill("Search models", "bea");
  await app.touch("Beacon");
  await app.until("the model", () => lastUpdate()?.model === "house/beacon");
  // The options are back with the choice.
  await sees("Options · Beacon");
  expect(sheet()?.textContent).not.toContain("Speed");
  expect(lastUpdate()?.speed).not.toBe("fast");
});

const short = () =>
  [...document.querySelectorAll("[role=menuitemradio]")].find(({ textContent }) => textContent === "5 min");

it("has the provider keep a conversation for as long as is chosen, where there is a choice", async () => {
  await sees("Cache1 hour");
  await app.touch("Cache: 1 hour");
  await app.until("the lifetimes", () => short() !== undefined);
  short()?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await app.until("the lifetime", () => lastUpdate()?.cache === 5);
  expect(lastUpdate()?.model).toBe("house/beacon");
});

it("has the level among the options", async () => {
  await sees("PermissionsStandard");
  expect(sheet()?.textContent).toContain("Options");
});

const markedRow = () => oneHere(`[data-setting="${T3.id}"]:has(.settings-mark)`);
it("leads from who limits the level in this turn to where that is said, and closes behind it", async () => {
  app.workFor("for a program", {
    askedBy: [{ id: T3.id, name: T3.name, limitsAt: { page: "security", row: T3.id }, isLifted: false }],
    levels: ["colleague"],
  });
  await app.open("for a program");
  await app.touch("Model: Echo, permission level Colleague · Loft t3");
  await app.touch("Permissions: Colleague · Loft t3");
  await app.until("the name", () => oneHere("[role=menu] p a") !== null);
  oneHere("[role=menu] p a")?.click();
  await app.until("its row", () => markedRow() !== null);
  expect(markedRow()?.textContent).toContain(T3.name);
  await app.until("the sheet to close", () => allHere("[aria-label=Models]").length === 0);
});

const lineInList = () => oneHere("[role=menu] p");
it("takes the limit off this turn in the list of levels, and puts it back in the same place", async () => {
  app.workFor("off with it", {
    askedBy: [{ id: T3.id, name: T3.name, limitsAt: { page: "security", row: T3.id }, isLifted: false }],
    levels: ["colleague"],
  });
  await app.open("off with it");
  await app.touch("Model: Echo, permission level Colleague · Loft t3");
  await app.touch("Permissions: Colleague · Loft t3");
  await app.until("the line", () => lineInList() !== null);
  await app.press("Take the limit of Loft t3 off this turn");
  await app.until("the limit to be off", () => lineInList()?.textContent === "No limit from Loft t3");
  // The sheet below it stays too.
  expect(sheet()).not.toBeNull();
  await app.press("Put the limit of Loft t3 back");
  await app.until("the limit to be back", () => lineInList()?.textContent === "In this turn: Colleague · Loft t3");
});

it("names the thread whose agent limits the turn, and takes that off there too", async () => {
  const threadId = ThreadId.make("off with it");
  const heldBy = [{ id: TokenId.make("level:colleague"), threadId, level: "colleague", isLifted: false }] as const;
  app.workFor("for a program", { heldBy });
  await app.open("for a program");
  await app.touch("Model: Echo, permission level Colleague · off with it");
  await app.touch("Permissions: Colleague · off with it");
  await app.until("the line", () => lineInList()?.textContent === "In this turn: Colleague · off with it");
  await app.press("Take the limit of off with it off this turn");
  await app.until("the limit to be off", () => lineInList()?.textContent === "No limit from off with it");
  oneHere("[role=menu] p button")?.click();
  await app.until("the limit to be back", () => oneHere("[role=menu] p a") !== null);
  oneHere("[role=menu] p a")?.click();
  await app.until("the sheet to close", () => allHere("[aria-label=Models]").length === 0);
  expect(window.location.pathname).toBe("/threads/off%20with%20it");
});
