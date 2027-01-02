import type { EngineModel } from "@loft/engine/Engine";
import { isAgentProtocol } from "@loft/domain/Provider";
import { findModel, Models as OfferedModels } from "@loft/plugin/server/Models";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Models, OnHeaders } from "./Models.ts";
import { DEMO, demoProvider } from "./demo.ts";
import { piModel, piProvider } from "./piProvider.ts";
import type { OnAnswered } from "./piProvider.ts";

const demoModel: EngineModel = {
  id: DEMO,
  name: "Echo",
  vendor: "demo",
  provider: "demo",
  efforts: ["off"],
  defaultEffort: "off",
  superseded: false,
  facts: {
    window: 128_000,
    longestInput: null,
    longestAnswer: 16_384,
    efforts: ["off"],
    takes: ["text", "image"],
    makes: ["text"],
    price: null,
  },
};

/**
 * The models of providers, whose keys Loft has. Pi would also take keys and tokens that it finds in the environment, and
 * send one meant for a proxy to the provider itself; it gets only these.
 */
export const ModelsLive = Layer.effect(
  Models,
  Effect.gen(function* () {
    const { providers: list } = yield* OfferedModels;
    const onHeaders = yield* OnHeaders;
    const isDemo = yield* Config.Boolean("LOFT_DEMO").pipe(Config.withDefault(false));
    const pace = yield* Config.Number("LOFT_DEMO_PACE").pipe(Config.withDefault(60));

    const own = isDemo ? [demoModel] : [];

    const get: Models["Service"]["get"] = Effect.fn("Models.get")(function* ({ chosen, window, options, onAnswered }) {
      if (isDemo && chosen.id === DEMO) {
        return demoProvider(window, pace);
      }
      const found = findModel(yield* list, chosen.id);
      if (found === undefined) {
        return undefined;
      }
      const { provider } = found;
      const { protocol } = found.model;
      if (!isAgentProtocol(protocol)) {
        return undefined;
      }
      const model = piModel(provider.name, { ...found.model, protocol }, chosen, window);
      const heard: OnAnswered = (response) => {
        onAnswered(response);
        if (response !== undefined) {
          onHeaders({ provider: provider.name, model: found.model.id, headers: response.headers });
        }
      };
      return { provider: piProvider(provider, model, chosen, options, heard), model };
    });

    return Models.of({ own, get });
  }),
);
