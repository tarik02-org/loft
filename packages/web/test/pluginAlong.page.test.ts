import { openApp, user } from "./app.ts";

import type { PluginInfo } from "@loft/domain/Plugin";
import { PluginId } from "@loft/domain/Plugin";
import { expect, it } from "vite-plus/test";

import { MODEL } from "./conversations.ts";

const info: PluginInfo = {
  // The plugin of an engine has the same ID.
  id: PluginId.make(MODEL.engine),
  name: "Harbour Agent",
  description: "Runs agents at the harbour.",
  leaves: null,
  needs: [],
  state: { _tag: "Off" },
  version: "1.0.0",
  comesAlong: true,
  problems: [],
  isByPlace: false,
  tools: [],
  actions: [],
};

it("says of a thread that its agent is off where nobody has turned on what came along, and turns it on", async () => {
  const app = await openApp(["waiting"], (server) => {
    server.answer("plugins.watch", () => [[info]]);
    server.answer("plugins.turn", () => undefined);
  });
  app.say("waiting", "idle", [user("First.")]);
  await app.open("waiting");
  await app.sees("Harbour Agent is turned off");
  await app.press("Turn on");
  await app.until("it to be turned on", () => app.server.asked("plugins.turn").length > 0);
  expect(app.server.asked("plugins.turn")).toEqual([{ id: info.id, isOn: true }]);
});
