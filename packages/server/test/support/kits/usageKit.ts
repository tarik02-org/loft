import { usagePlugin } from "@loft/plugin-usage/server/plugin";
import { Sums } from "@loft/plugin-usage/server/Sums";
import * as Effect from "effect/Effect";

import { installedPlugins } from "../installed.ts";
import { lettingOut } from "../lettingOut.ts";

const app = lettingOut([usagePlugin], Sums, "sums");

/** All that come with Loft, and what lets a test ask for what the page shows. */
export const WITH_USAGE = [...installedPlugins, app.plugin];

/** What was spent on models of a provider. */
export const spentAt = (provider: string, days = 1, timeZone = "UTC") =>
  Effect.map(
    Effect.flatMap(app.services, (sums) => sums.days(days, timeZone)),
    (all) => all.filter(({ model }) => model.startsWith(`${provider}/`)),
  );
