import { oneHere, openApp } from "./app.ts";

import { ModelId } from "@loft/domain/Model";
import type { ProviderIssue } from "@loft/domain/ProviderHealth";
import { changedBy } from "@loft/domain/SettingsChange";
import type { Zone } from "@loft/domain/Zone";
import { ZoneId } from "@loft/domain/Zone";
import { expect, it } from "vite-plus/test";

let work: Zone = { id: ZoneId.make("work"), name: "Work", isUsual: true, settings: {} };
const provider = "gateway";
const model = ModelId.make("gateway/opus");
let issues: ReadonlyArray<ProviderIssue> = [
  { provider, model, state: "half_open", reason: "rate_limit", failures: 1, until: 100 },
  { provider, model: null, state: "auth_broken", reason: "auth", failures: 1, until: null },
];

const app = await openApp(["Harbour"], (server) => {
  server.answer("harnesses.kinds", () => []);
  server.answer("providers.health", () => issues);
  server.answer("providers.resetHealth", (key) => {
    issues = issues.filter((issue) => issue.provider !== key.provider || issue.model !== key.model);
  });
  server.answer("settings.get", () => ({ failover: { allowHarnessSwitch: true, delaySeconds: 30 } }));
  server.answer("zones.list", () => [work, { ...work, id: ZoneId.make("home"), name: "Home", isUsual: false }]);
  server.answer("zones.update", ({ settings }) => {
    work = { ...work, settings: changedBy(work.settings, settings ?? {}) };
    return work;
  });
});

it("resets only the model that was chosen and shows the remaining problem", async () => {
  window.history.pushState(null, "", "/?settings=models");
  await app.sees("Rate limit");
  await app.press("Reset health of gateway/opus");
  await app.misses("Rate limit");
  await app.sees("Sign-in failed");
  expect(app.server.asked("providers.resetHealth")).toEqual([{ provider, model }]);
});

it("can turn a handoff off for a zone and then inherit it again", async () => {
  window.history.pushState(null, "", "/?settings=models&place=work");
  await app.sees("From Everywhere");
  oneHere('[role=switch][aria-label="Allow a different harness"]')?.click();
  await app.until("the zone to say no", () => work.settings.failover?.allowHarnessSwitch === false);
  expect(oneHere('[role=switch][aria-label="Allow a different harness"]')?.getAttribute("aria-checked")).toBe("false");
  await app.press("Reset Allow a different harness");
  await app.until("the zone to inherit again", () => work.settings.failover === undefined);
});

const delay = () => document.querySelector<HTMLInputElement>('input[aria-label^="Delay before switching"]');

it("lets a zone switch immediately and reset to the inherited delay", async () => {
  window.history.pushState(null, "", "/?settings=models&place=work");
  await app.until("the inherited delay", () => delay()?.value === "30");

  const field = await app.fill(
    "Delay before switching, seconds: Time to choose something else once a backup is to take over. 0 means switch immediately.",
    "0",
  );
  field.blur();
  await app.until("the zone to switch immediately", () => work.settings.failover?.delaySeconds === 0);

  expect(delay()?.value).toBe("0");

  await app.press("Reset Delay before switching, seconds");
  await app.until(
    "the delay to be inherited again",
    () => work.settings.failover === undefined && delay()?.value === "30",
  );
});

it("waits for ten minutes by default, and lets a zone never wait and never switch after a wait", async () => {
  window.history.pushState(null, "", "/?settings=models&place=work");
  const name = "Wait for a limit, up to minutes";
  await app.until(
    "the default",
    () => document.querySelector<HTMLInputElement>(`input[aria-label^="${name}"]`)?.value === "10",
  );
  const says = "If it takes longer, a backup takes over. 0 means never wait if there's a backup.";
  const field = await app.fill(`${name}: ${says}`, "0");
  field.blur();
  await app.until("the zone not to wait", () => work.settings.failover?.waitMinutes === 0);

  oneHere('[role=switch][aria-label="Switch after waiting"]')?.click();
  await app.until("the zone not to switch", () => work.settings.failover?.switchAfterWait === false);
  expect(work.settings.failover).toEqual({ waitMinutes: 0, switchAfterWait: false });
});
