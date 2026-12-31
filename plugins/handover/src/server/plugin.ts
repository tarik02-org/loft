import { Handovers } from "@loft/plugin/server/Handovers";
import { Models } from "@loft/plugin/server/Models";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";

import { brief } from "./brief.ts";
import { summary } from "./summary.ts";

/** More ways to hand a long conversation over to another engine. */
export const handoverPlugin = ServerPlugin.make({
  id: "handover",
  name: "Handoff summaries",
  description:
    "Hands a long thread off to another harness as a summary, or as a few lines with a way to look up the rest.",
  // What Loft does by itself asks no model.
  isOffAtFirst: true,
  layer: Handovers.addMade(
    Effect.gen(function* () {
      return [summary(yield* Models), brief];
    }),
  ),
});

export default handoverPlugin;
