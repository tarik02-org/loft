import { Pages } from "@loft/plugin/web/Pages";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { later } from "@loft/ui/later";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DatabaseIcon } from "lucide-react";

import { Client, within } from "../client/freshness.ts";
import { modelsDevClient } from "../client/plugin.ts";
import { FRESHNESS } from "./parts.ts";

const FreshnessPage = later(() => import("./FreshnessPage.tsx").then((file) => file.FreshnessPage));

/** Says in the settings how fresh the data is. */
export const modelsDevWebPlugin = WebPlugin.drawn(modelsDevClient, {
  layer: Layer.unwrap(
    Effect.map(Client, (client) =>
      Layer.mergeAll(
        Pages.add({
          at: "settings",
          title: "models.dev",
          icon: DatabaseIcon,
          parts: Object.values(FRESHNESS),
          about: "models",
          body: () => within(client)(<FreshnessPage />),
        }),
      ),
    ),
  ),
});

export default modelsDevWebPlugin;
