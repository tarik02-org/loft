import { EngineFailed } from "@loft/engine/Engine";
import { Limits } from "@loft/plugin-usage/contract/Limits";
import { signInsOf } from "@loft/plugin-usage/contract/signIns";
import { whileThere } from "@loft/plugin/Others";
import type { HarnessHome } from "@loft/plugin/server/HarnessHome";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { KIND, variablesOf } from "./antigravity.ts";
import { limitsSaid } from "./limitsSaid.ts";

/**
 * Has the plugin that shows limits ask the program, for as long as that runs. A program that works with an agent cannot be
 * asked: it says nothing of them over ACP. So each time one is started, and asks no model anything.
 */
export const tellingLimits = ({ whereabouts, printed }: Pick<HarnessHome, "printed" | "whereabouts">) =>
  whileThere(
    Limits,
    Layer.effectDiscard(
      Effect.gen(function* () {
        const { source } = yield* signInsOf(KIND);
        yield* Limits.put(
          source(
            Effect.fnUntraced(function* ({ models, ...place }, starts) {
              if (!starts) {
                return undefined;
              }
              const where = yield* whereabouts(place);
              if (where._tag !== "There") {
                return yield* new EngineFailed({ operation: "count", cause: "It is not on its host yet" });
              }
              const { folder, program } = where.found;
              const said = yield* printed(place, [program, "usage", "--json"], variablesOf(folder));
              const limits = said.exitCode === 0 ? limitsSaid(said.text, models) : undefined;
              return (
                limits ??
                (yield* new EngineFailed({
                  operation: "count",
                  cause: said.troubles || `It ended with ${said.exitCode}.`,
                }))
              );
            }),
          ),
        );
      }),
    ),
  );
