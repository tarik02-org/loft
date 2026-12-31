import { calls, oneHere, openApp, user } from "./app.ts";

import type { Ask } from "@loft/domain/Request";
import { changedBy } from "@loft/domain/SettingsChange";
import type { Settings } from "@loft/domain/Settings";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

import { watchActing } from "../src/host/acting.ts";

// What a person sees of requests that agents did not wait for, and where they say that agents do.

watchActing();
let settings: Settings = {};
const app = await openApp(["tides", "harbour", "pier"], (server) => {
  server.answer("requests.byHand", () => []);
  server.answer("policies.list", () => []);
  server.answer("settings.get", () => settings);
  server.answer("settings.change", (change) => {
    settings = changedBy(settings, change);
    return settings;
  });
});

const ASK: Ask = { _tag: "Approval", action: { kind: "tool.call", target: "pulls/merge", detail: "{}" } };

const card = () => oneHere("main form");
const text = () => card()?.textContent ?? "";
const ring = () => card()?.querySelector<SVGElement>("[data-runs-out]") ?? null;
const said = () => document.querySelector("[data-slot=popover-popup]")?.textContent ?? "";
const move = () => {
  window.dispatchEvent(new Event("pointermove"));
};
/** As with a finger, which has no pointer to rest on it. */
const tapMark = () => {
  flushSync(() => {
    card()?.querySelector<HTMLElement>("[data-goes-on]")?.click();
  });
};

it("says in a word that the agent has gone on, and the rest at the mark, and can still be allowed", async () => {
  app.say("tides", "idle", [user("Merge it"), calls("call", "pulls__merge", {})]);
  app.ask("tides", "call", ASK, { leftAt: 1 });
  await app.open("tides");
  await app.until("the word", () => text().includes("Continued"));
  expect(text()).not.toContain("without an answer");
  expect(ring()).toBeNull();
  tapMark();
  await app.until("the rest", () => said().includes("The agent has continued without an answer."));
  tapMark();
  await app.until("it closed", () => said() === "");
  const allow = await app.button("Allow");
  flushSync(() => {
    allow.click();
  });
  await app.until("the answer", () => app.server.asked("requests.answer").length === 1);
  expect(app.server.asked("requests.answer")).toMatchObject([{ answer: { _tag: "Approved" } }]);
});

it("has a ring run out around the mark until the agent goes on, by what the server says, and words only there", async () => {
  app.say("harbour", "running", [user("Merge it"), calls("call", "pulls__merge", {})]);
  const at = Date.now() + 100_000;
  app.ask("harbour", "call", ASK, { goesOnAt: at });
  await app.open("harbour");
  await app.until("the ring", () => ring() !== null);
  expect(text()).not.toMatch(/ontinue/);
  const mark = card()?.querySelector("[data-goes-on]");
  // Who has it read aloud hears when that is, and no numbers that change.
  expect(mark?.getAttribute("aria-label")).toMatch(
    /^Continues without you at .+, or later while you are here\. Nothing/,
  );
  expect(document.querySelector("main form [aria-live], main form [role=timer]")).toBeNull();
  tapMark();
  await app.until("the time", () => /^Continues without you in 1m 3\ds\. Nothing is allowed by that\.$/.test(said()));
  const [first, left] = [said(), ring()?.style.strokeDashoffset];
  await app.until("the next second", () => said() !== first && ring()?.style.strokeDashoffset !== left);

  // The approver sees less risk, or the settings are other ones.
  app.ask("harbour", "call", ASK, { goesOnAt: at - 60_000 });
  await app.until("the new time", () => /without you in 3\ds/.test(said()));
  app.ask("harbour", "call", ASK);
  await app.until("no time", () => ring() === null && card()?.querySelector("[data-goes-on]") === null);
  const allow = await app.button("Allow");
  app.ask("harbour", "call", ASK, { goesOnAt: Date.now() - 5000 });
  await app.until("the end", () => Number(ring()?.style.strokeDashoffset) === -1);
  app.ask("harbour", "call", ASK, { leftAt: Date.now() });
  await app.until("what it says then", () => ring() === null && text().includes("Continued"));
  expect(await app.button("Allow")).toBe(allow);
});

it("has the server wait while somebody is there, and says so in place of counting", async () => {
  app.say("pier", "running", [user("Merge it"), calls("call", "pulls__merge", {})]);
  app.ask("pier", "call", ASK);
  const held = () => app.server.asked("requests.hold", ({ requestId }) => requestId === "pier call").length;
  await app.open("pier");
  await app.button("Allow");
  move();
  // Its agent waits anyway.
  expect(held()).toBe(0);

  const now = Date.now();
  app.ask("pier", "call", ASK, { goesOnAt: now + 160_000, held: { until: now + 60_000, lasted: 60_000 } });
  await app.until("it to be told", () => held() === 1);
  move();
  move();
  expect(held()).toBe(1);

  tapMark();
  await app.until("what it says", () => said() !== "");
  expect(said()).toBe("Waits while you are here, then continues without you in 1m 40s. Nothing is allowed by that.");
  const left = ring()?.style.strokeDashoffset;
  const since = Date.now();
  await app.until("a second to pass", () => Date.now() - since > 1200);
  expect(said()).toContain("in 1m 40s");
  expect(ring()?.style.strokeDashoffset).toBe(left);

  app.ask("pier", "call", ASK, { goesOnAt: Date.now() + 100_500, held: { until: Date.now() + 500, lasted: 60_000 } });
  await app.until("the time to go on", () => /^Continues without you in 1m 3\ds\./.test(said()));
});

const field = () =>
  document.querySelector<HTMLElement>(`[role=dialog] [role=combobox][aria-label="When you don't answer"]`);
const option = () =>
  [...document.querySelectorAll<HTMLElement>("[role=option]")].find(({ textContent }) => textContent === "Wait");

it("has agents wait for as long as it takes once that is chosen", async () => {
  window.history.pushState(null, "", "/?settings=permissions");
  await app.until("the setting", () => field()?.textContent === "Continue without it");
  flushSync(() => {
    field()?.click();
  });
  await app.until("the choice", () => option() !== undefined);
  flushSync(() => {
    option()?.click();
  });
  await app.until("it to be kept", () => settings.unanswered !== undefined);
  expect(settings).toEqual({ unanswered: "wait" });
});
