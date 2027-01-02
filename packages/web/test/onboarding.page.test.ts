import { queries } from "@loft/client/queries/lists";
import { authQuery, queryClient } from "@loft/client/connection/client";
import { openApp } from "./app.ts";

import { ServiceId } from "@loft/domain/Connection";
import { EnvironmentId } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import type { PluginInfo } from "@loft/domain/Plugin";
import { PluginId } from "@loft/domain/Plugin";
import { ALL_ZONES } from "@loft/domain/Zones";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import { ForgeKind } from "@loft/plugin-coding/contract/Forge";
import { TelegramRpcs } from "@loft/plugin-telegram/TelegramRpcs";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

const plugin = (
  id: string,
  name: string,
  state: PluginInfo["state"] = { _tag: "Running" },
  needs: ReadonlyArray<string> = [],
): PluginInfo => ({
  id: PluginId.make(id),
  name,
  description: `${name} plugin`,
  leaves: null,
  needs: needs.map((one) => PluginId.make(one)),
  state,
  problems: [],
  isByPlace: false,
  tools: [],
  actions: [],
});

const LOCAL_ENV: Environment = {
  id: EnvironmentId.make("local"),
  name: "local",
  target: { _tag: "Local" },
  zones: ALL_ZONES,
};

let infos: Array<PluginInfo> = [
  plugin("pi", "Pi"),
  plugin("claude", "Claude Agent"),
  plugin("coding", "Coding", { _tag: "Off" }),
  plugin("github", "GitHub", { _tag: "Off" }, ["coding"]),
  plugin("crafts", "Crafts"),
  plugin("telegram", "Telegram"),
];

const app = await openApp(["Other thread"], (server) => {
  server.answerFor("telegram", TelegramRpcs, { bots: () => [] });
  server.answerFor("coding", CodingRpcs, {
    hosts: () => [
      [
        {
          kind: ForgeKind.make("github"),
          name: "GitHub",
          logo: "",
          address: "https://github.com",
          pages: [],
          repositories: "^/(?<repository>[^/]+/[^/]+)(?=/|$)",
          service: ServiceId.make("github"),
          can: ["code" as const, "repos" as const],
        },
      ],
    ],
    accounts: () => ({ accounts: [], sites: [] }),
    links: () => [],
  });
  server.answer("threads.list", () => []);
  server.answer("providers.models", () => []);
  server.answer("providers.list", () => []);
  server.answer("harnesses.list", () => []);
  server.answer("harnesses.kinds", () => []);
  server.answer("computers.waiting", () => []);
  server.answer("environments.visits", () => []);
  server.answer("environments.list", () => [LOCAL_ENV]);
  server.answer("plugins.watch", () => [infos]);
  server.answer("plugins.turn", ({ id, isOn }) => {
    infos = infos.map((one) => (one.id === id ? { ...one, state: isOn ? { _tag: "Running" } : { _tag: "Off" } } : one));
    server.tell("plugins.watch", [infos]);
    return undefined;
  });
});

it("auto-opens Step 0 plugin picker on a fresh Loft, toggles plugins with dependencies, and runs the spotlight tour", async () => {
  await app.until("Step 0 plugin picker modal", () =>
    document.body.textContent.includes("Choose which parts of Loft to turn on"),
  );

  queryClient.setQueryData(authQuery.queryKey, {
    state: "signedIn",
    passkeys: false,
    isOwnComputer: true,
    hasNoPassword: true,
  });
  const githubSwitch = document.querySelector<HTMLElement>('[role="switch"][aria-label="GitHub"]');
  expect(githubSwitch).not.toBeNull();
  flushSync(() => {
    githubSwitch?.click();
  });
  await app.until("GitHub and its Coding dependency turned on", () => app.server.asked("plugins.turn").length >= 2);
  expect(app.server.asked("plugins.turn")).toEqual([
    { id: PluginId.make("coding"), isOn: true },
    { id: PluginId.make("github"), isOn: true },
  ]);

  await app.press("Start guided tour");
  await app.until(
    "spotlight popover on Settings -> Models",
    () =>
      document.querySelector("[data-onboarding-popover]")?.textContent.includes("Add a model in Settings → Models") ===
      true,
  );
  await app.until("Settings -> Models open", () => document.querySelector('[data-page="models"]') !== null);

  await app.press("Next");
  await app.until(
    "spotlight popover on Environments (Local)",
    () => document.querySelector("[data-onboarding-popover]")?.textContent.includes("Work on this computer") === true,
  );

  await app.press("Next");
  await app.until(
    "spotlight popover on Connections -> Coding",
    () =>
      document.querySelector("[data-onboarding-popover]")?.textContent.includes("Connect your coding accounts") ===
      true,
  );
  expect(window.location.pathname).toBe("/connections");
  expect(new URLSearchParams(window.location.search).get("section")).toBe("coding");
  await app.until(
    "Coding choices",
    () =>
      document.querySelector('[data-anchor="connections"] [data-part-body] > section [aria-label="Connect GitHub"]') !==
      null,
  );

  await app.press("Skip tour");
  const reminder = "[data-app-sidebar] [data-onboarding-resume]";
  await app.until("Resume in Connections", () => document.querySelector(reminder) !== null);
  expect(document.querySelector(reminder)?.closest("[inert]")).toBeNull();
  await app.touch("Resume setup tour");
  await app.until(
    "resumed Coding in Connections",
    () =>
      document.querySelector("[data-onboarding-popover]")?.textContent.includes("Connect your coding accounts") ===
      true,
  );

  await app.press("Next");
  await app.until(
    "Chats choices in Connections",
    () =>
      document.querySelector(
        '[data-anchor="connections"] [data-part-body] > section [aria-label="Connect Telegram"]',
      ) !== null,
  );
  expect(new URLSearchParams(window.location.search).get("section")).toBe("chats");
  expect(document.querySelector("[data-onboarding-popover]")?.textContent).toContain("Connect your chats");

  await app.press("Next");
  await app.until(
    "spotlight popover on Home composer",
    () => document.querySelector("[data-onboarding-popover]")?.textContent.includes("Start your first thread") === true,
  );
  await app.until(
    "Home composer mounted",
    () => document.querySelector('[data-onboarding-target="composer"]') !== null,
  );

  app.key("Escape");
  await app.until("spotlight tour closed", () => document.querySelector("[data-onboarding-tour]") === null);
  await app.until(
    "Resume setup tour chip in sidebar",
    () => document.querySelector("[data-onboarding-resume]") !== null,
  );

  app.know("Other thread", {});
  await app.until(
    "thread created while skipped",
    () => queryClient.getQueryData(queries.threads.queryKey)?.length === 1,
  );
  const resumeBtn = document.querySelector<HTMLButtonElement>("[data-onboarding-resume] button");
  flushSync(() => {
    resumeBtn?.click();
  });
  await app.until(
    "resumed spotlight on the composer",
    () => document.querySelector("[data-onboarding-popover]")?.textContent.includes("Start your first thread") === true,
  );

  await app.press("Skip tour");
  await app.until("Resume chip back in sidebar", () => document.querySelector("[data-onboarding-resume]") !== null);
  const dismissBtn = document.querySelector<HTMLButtonElement>('[aria-label="Dismiss setup tour"]');
  flushSync(() => {
    dismissBtn?.click();
  });
  await app.until(
    "Resume chip permanently dismissed",
    () => document.querySelector("[data-onboarding-resume]") === null,
  );
});
