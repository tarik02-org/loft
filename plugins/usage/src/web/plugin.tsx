import { Pages } from "@loft/plugin/web/Pages";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { later } from "@loft/ui/later";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ChartColumnIcon } from "lucide-react";

import { Client, within } from "../client/days.ts";
import { usageClient } from "../client/plugin.ts";

const Usage = later(() => import("./Usage.tsx").then((file) => file.Usage));

/** The page of what agents used, and of what is left. */
export const usageWebPlugin = WebPlugin.drawn(usageClient, {
  layer: Layer.unwrap(
    Effect.map(Client, (client) =>
      Pages.add({
        at: "app",
        title: "Usage",
        icon: ChartColumnIcon,
        words: "cost price money tokens spent spending limits quota left remaining plan statistics project model",
        body: () => within(client)(<Usage />),
      }),
    ),
  ),
});

export default usageWebPlugin;
