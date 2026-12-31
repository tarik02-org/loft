import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { makerFor } from "@loft/plugin/Plugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { expect, it, vi } from "vite-plus/test";

vi.mock("virtual:plugin-sources", () => {
  const plugin = makerFor<never>()({
    id: "coding",
    name: "Coding",
    description: "",
    layer: Layer.effectDiscard(Effect.die(new Error("no tab is called so"))),
  });
  return { sources: { coding: () => Promise.resolve({ default: plugin }) } };
});

it("says of a plugin that its part in the app did not start, though it runs on the server", async () => {
  const app = await openApp(["garden"], (server) => {
    server.answer("plugins.watch", () => [[coding]]);
  });
  await app.open("garden");
  window.history.pushState(null, "", "/threads/garden?settings=plugins");
  await app.until("why", () => document.body.textContent.includes("Its part of the app didn't start:"));
  expect(document.body.textContent).toContain("no tab is called so");
});
