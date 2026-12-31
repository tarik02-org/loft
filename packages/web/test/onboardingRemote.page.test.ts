import { unsavedHere } from "@loft/client/unsaved/unsaved";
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
  const basics = [coding, plugin("pi", "Pi"), plugin("crafts", "Crafts")];
  const sandbox = plugin("microsandbox", "Microsandbox");
  server.answer("plugins.watch", () => [[...basics, sandbox]]);
  server.answer("plugins.turn", () => {
    server.tell("plugins.watch", [[...basics, { ...sandbox, state: { _tag: "Off" } }]]);
  });
});

it("shows setup on the phone threads page, yields to a provider dialog and skips Coding without a forge", async () => {
  await app.until("Step 0 plugin picker modal", () =>
    document.body.textContent.includes("Choose which parts of Loft to turn on"),
  );
  expect(document.body.textContent).toContain("Remote server");
  expect(window.location.pathname).toBe("/threads");
  await app.press("Skip for now");
  await app.touch("Resume setup tour");

  await app.press("Minimal");
  await app.until("Minimal disables sandbox provider", () =>
    app.server.asked("plugins.turn").some(({ id, isOn }) => id === "microsandbox" && !isOn),
  );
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

  const release = unsavedHere.hold({
    name: "Model",
    isUnsaved: () => true,
    canBeSaved: () => true,
    save: () => Promise.resolve(true),
    discard: () => undefined,
  });
  await app.press("Next");
  await app.press("Cancel");
  release();
  await app.until(
    "Models tour still open",
    () => document.querySelector("[data-onboarding-popover]")?.textContent.includes("Add a model") === true,
  );
  await app.press("Next");
  await app.until(
    "spotlight on Remote Environments",
    () =>
      document.querySelector("[data-onboarding-popover]")?.textContent.includes("Give agents somewhere to work") ===
      true,
  );

  expect(document.querySelector("[data-onboarding-popover]")?.textContent).not.toContain("sandbox template");
  await app.press("Next");
  await app.until("advances to Passkey or Home composer", () => {
    const text = document.querySelector("[data-onboarding-popover]")?.textContent ?? "";
    return text.includes("Add a passkey in Settings → Sign-in") || text.includes("Start your first thread");
  });
  if (document.querySelector("[data-onboarding-popover]")?.textContent.includes("Add a passkey")) {
    await app.press("Next");
  }
  await app.until(
    "phone composer and its guide",
    () =>
      document.querySelector('[data-onboarding-target="composer"]') !== null &&
      document.querySelector("[data-onboarding-popover]")?.textContent.includes("Start your first thread") === true,
  );
});
