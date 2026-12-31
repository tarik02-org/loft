import { Models as OfferedModels } from "@loft/plugin/server/Models";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ModelsLive } from "../src/server/models/ModelsLive.ts";

/** The stand-in for a model that Pi has itself, which says so many tokens in a second. */
export const demoModels = (pace: number) =>
  ModelsLive.pipe(
    Layer.provide(
      ConfigProvider.layer(ConfigProvider.fromUnknown({ LOFT_DEMO: "true", LOFT_DEMO_PACE: String(pace) })),
    ),
    Layer.provide(Layer.mock(OfferedModels, { providers: Effect.succeed([]) })),
    Layer.orDie,
  );
