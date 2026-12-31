import { PHONE, sizePage } from "./page.ts";
import { coding } from "./runningPlugin.ts";
import { flushSync } from "react-dom";
import { openApp } from "./app.ts";

import type { PluginInfo } from "@loft/domain/Plugin";
import { PluginId } from "@loft/domain/Plugin";
import { expect, it } from "vite-plus/test";

const plugin = (id: string, name: string): PluginInfo => ({
  id: PluginId.make(id),
  name,
  description: `${name} plugin`,
  leaves: null,
  needs: [],
  state: { _tag: "Running" },
  problems: [],
  isByPlace: false,
  tools: [],
  actions: [],
});

sizePage(PHONE);
const app = await openApp([], (server) => {
  server.answer("providers.models", () => []);
  server.answer("providers.list", () => []);
  server.answer("providers.presets", () => []);
  server.answer("harnesses.list", () => []);
  server.answer("harnesses.kinds", () => []);
  server.answer("computers.waiting", () => []);
  server.answer("environments.visits", () => []);
  server.answer("environments.list", () => []);
  server.answer("plugins.watch", () => [[coding, plugin("pi", "Pi"), plugin("crafts", "Crafts")]]);
});

it("shows setup on the phone threads page, yields to a provider dialog and skips Coding without a forge", async () => {
  await app.until("Step 0 plugin picker modal", () =>
    document.body.textContent.includes("Choose which parts of Loft to turn on"),
  );
  expect(document.body.textContent).toContain("Remote server");
  expect(window.location.pathname).toBe("/threads");
  await app.press("Skip for now");
  await app.touch("Resume setup tour");

  await app.press("Start guided tour");
  await app.until(
    "spotlight on Settings -> Models",
    () =>
      document.querySelector("[data-onboarding-popover]")?.textContent.includes("Add a model in Settings → Models") ===
      true,
  );
  await app.until("Models page mounted", () => document.querySelector('[data-page="models"]') !== null);

  const add = [...document.querySelectorAll<HTMLButtonElement>(`[data-setting="page:apis"] button`)].find(
    (one) => one.textContent.trim() === "Add",
  );
  expect(add).toBeDefined();
  flushSync(() => {
    add?.click();
  });
  await app.until(
    "spotlight yields while nested dialog is open",
    () => document.querySelector("[data-onboarding-tour]") === null,
  );

  app.key("Escape");
  await app.until(
    "spotlight returns after closing nested dialog",
    () =>
      document.querySelector("[data-onboarding-popover]")?.textContent.includes("Add a model in Settings → Models") ===
      true,
  );

  await app.press("Next");
  await app.until(
    "spotlight on Remote Environments",
    () =>
      document.querySelector("[data-onboarding-popover]")?.textContent.includes("Give agents somewhere to work") ===
      true,
  );

  await app.press("Next");
  await app.until("advances to Passkey or Home composer", () => {
    const text = document.querySelector("[data-onboarding-popover]")?.textContent ?? "";
    return text.includes("Add a passkey in Settings → Sign-in") || text.includes("Start your first thread");
  });
});
