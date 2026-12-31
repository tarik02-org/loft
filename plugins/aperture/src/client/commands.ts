import { makeCommand } from "@loft/plugin/client/Command";

import { PLUGIN } from "../mention.ts";

export const SHOW_BROWSER = makeCommand({
  plugin: PLUGIN,
  name: "toggle",
  title: "Show or hide the browser",
  group: "Tabs",
  keys: ["Mod+Shift+J"],
});
