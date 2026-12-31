import type { PluginInfo } from "@loft/domain/Plugin";
import { PluginId } from "@loft/domain/Plugin";

/** What the server says of a plugin that runs, and whose half in the app a test needs. */
export const coding: PluginInfo = {
  id: PluginId.make("coding"),
  name: "Coding",
  description: "Pull requests.",
  leaves: null,
  needs: [],
  state: { _tag: "Running" },
  problems: [],
  isByPlace: false,
  tools: [],
  actions: [],
};
