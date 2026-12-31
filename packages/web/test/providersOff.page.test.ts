import { openApp, user } from "./app.ts";

import type { Harness } from "@loft/domain/Harness";
import { HarnessKindId } from "@loft/domain/Harness";
import type { Provider } from "@loft/domain/Provider";
import { ProviderName } from "@loft/domain/Provider";
import type { TurnedOff } from "@loft/domain/TurnedOff";
import { beforeEach, expect, it } from "vite-plus/test";

import { MODEL } from "./conversations.ts";

const [DEMO, PLAN] = [ProviderName.make(MODEL.provider), ProviderName.make("plan")];
const service: Provider = {
  name: DEMO,
  baseUrl: "https://demo.example",
  protocol: null,
  credential: null,
  ownsKey: false,
  headers: [],
  offersAll: true,
  variable: null,
  models: [],
};
const program: Harness = {
  name: PLAN,
  kind: HarnessKindId.make("oars"),
  environmentId: null,
  folder: "~/plan",
  program: null,
  repository: null,
  state: { _tag: "SignedOut", version: "2.1.0" },
  models: [],
  signIn: "oars login",
};

let off: ReadonlyArray<TurnedOff> = [];
const app = await openApp(["waiting"], (loft) => {
  loft.answer("turnedOff.list", () => off);
  loft.answer("turnedOff.set", ({ isOff, ...row }) => {
    off = isOff ? [...off, row] : off.filter((one) => one.page !== row.page || one.row !== row.row);
  });
  loft.answer("providers.list", () => [service]);
  loft.answer("providers.models", () => [
    { ...MODEL, ...(off.some(({ row }) => row === DEMO) ? { isOff: true } : {}) },
  ]);
  loft.answer("harnesses.list", () => [program]);
  loft.answer("harnesses.look", () => program);
});

beforeEach(async () => {
  off = [];
  window.history.pushState(null, "", "/");
  app.server.tell("changes.watch", [["turnedOff"]]);
  await app.until("no settings", () => document.querySelector("[role=dialog]") === null);
});

const dialog = () => document.querySelector("[role=dialog]")?.textContent ?? "";
const rowOf = (name: string) =>
  document.querySelector(`[role=dialog] [aria-label="More for ${name}"]`)?.closest("[data-setting]")?.textContent ?? "";

it("turns a service and a program off and on in the menu of their rows", async () => {
  window.history.pushState(null, "", "/?settings=apis");
  await app.until("both", () => rowOf(PLAN).includes("Not signed in") && rowOf(DEMO).includes("0 of 0 models"));
  for (const name of [DEMO, PLAN]) {
    await app.press(`More for ${name}`);
    await app.press("Turn off");
    await app.until("it to be off", () => rowOf(name).includes("Turned off"));
  }
  expect(off).toEqual([
    { page: "apis", row: DEMO },
    { page: "apis", row: PLAN },
  ]);
  expect(rowOf(PLAN)).not.toContain("Not signed in");

  // Its own page says so too, and asks the program nothing.
  const before = app.server.asked("harnesses.look").length;
  await app.press(PLAN);
  await app.until("its page", () => dialog().includes("All providers") && dialog().includes("Turned off"));
  expect(app.server.asked("harnesses.look")).toHaveLength(before);
  await app.press("All providers");

  await app.press(`More for ${PLAN}`);
  await app.press("Turn on");
  await app.until("it to be as it was", () => rowOf(PLAN).includes("Not signed in"));
  expect(off).toEqual([{ page: "apis", row: DEMO }]);
});

it("has no switch in a place for one that is off everywhere", async () => {
  const switches = () => document.querySelectorAll(`[role=dialog] [role=switch][aria-label="${DEMO}"]`).length;
  window.history.pushState(null, "", "/?settings=general");
  await app.until("its switch", () => switches() === 1);
  off = [{ page: "apis", row: DEMO }];
  app.server.tell("changes.watch", [["turnedOff"]]);
  await app.until("no switch", () => switches() === 0);
  expect(dialog()).toContain("General");
});

it("says of a thread that the provider of its model is off, and leads to it", async () => {
  app.say("waiting", "idle", [user("First.")]);
  await app.open("waiting");
  await app.sees("First.");
  await app.misses("demo is turned off");
  off = [{ page: "apis", row: DEMO }];
  app.server.tell("changes.watch", [["turnedOff"]]);
  await app.sees("demo is turned off");
  await app.press("Providers…");
  await app.until("its row", () => rowOf(DEMO) !== "");
  expect(rowOf(DEMO)).toContain("Turned off");
});
