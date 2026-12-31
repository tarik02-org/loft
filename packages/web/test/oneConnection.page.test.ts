import { openApp } from "./app.ts";

import { PluginId } from "@loft/domain/Plugin";
import type { PluginInfo } from "@loft/domain/Plugin";
import { expect, it } from "vite-plus/test";

import { sources } from "virtual:plugin-sources";

const running = Object.keys(sources).map((id): PluginInfo => ({
  id: PluginId.make(id),
  name: id,
  description: "",
  leaves: null,
  needs: [],
  state: { _tag: "Running" },
  problems: [],
  isByPlace: false,
  tools: [],
  actions: [],
}));

it("opens one connection, however many plugins run", async () => {
  const { server, until } = await openApp([], (at) => {
    at.answer("plugins.watch", () => [running]);
  });
  await until("several plugins to ask something", () => server.askingPlugins.size > 1);
  expect(server.tried).toEqual(["/api/rpc"]);
});
