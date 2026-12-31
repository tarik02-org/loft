import { Pages } from "@loft/plugin/web/Pages";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import * as Effect from "effect/Effect";
import { MegaphoneIcon } from "lucide-react";

import { PLUGIN } from "../Topic.ts";
import { makeClient, within } from "./topic.ts";
import { PARTS, TopicSettings } from "./TopicSettings.tsx";

export const ntfyWebPlugin = WebPlugin.make({
  id: PLUGIN,
  name: "ntfy",
  description: "Notifications through ntfy.",
  layer: Pages.addMade(
    Effect.map(makeClient, (client) => ({
      at: "settings",
      about: "plugin",
      title: "ntfy",
      icon: MegaphoneIcon,
      parts: Object.values(PARTS),
      body: () => within(client)(<TopicSettings />),
    })),
  ),
});

export default ntfyWebPlugin;
