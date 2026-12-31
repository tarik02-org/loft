import { throughOutages } from "@loft/database/statements";
import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Spending } from "@loft/plugin/server/Spending";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Limits } from "../contract/Limits.ts";
import { PLUGIN } from "../topics.ts";
import { Answered, handlers } from "./handlers.ts";
import { LimitsLive } from "./LimitsLive.ts";
import { LimitStoreLive } from "./LimitStore.ts";
import { migrations, topics } from "./migrations.ts";
import { Sums, SumsLive } from "./Sums.ts";

const counting = Layer.effectDiscard(
  Effect.gen(function* () {
    const sums = yield* Sums;
    yield* Spending.put(sums);
    // From here on nothing is missed.
    yield* Effect.forkScoped(throughOutages(sums.catchUp));
  }),
);

/** What agents used and cost, by day, project and model, and how much is left of the limits of providers. */
export const usagePlugin = ServerPlugin.make({
  id: PLUGIN,
  name: "Usage",
  description: "Shows what agents use, what it costs, and how much is left of the limits of your providers.",
  tables: { migrations, topics },
  gives: [Limits],
  layer: Layer.merge(counting, Layer.provide(answers(Answered), handlers)).pipe(
    Layer.provideMerge(Layer.provideMerge(LimitsLive, Layer.merge(SumsLive, LimitStoreLive))),
  ),
});

export default usagePlugin;
