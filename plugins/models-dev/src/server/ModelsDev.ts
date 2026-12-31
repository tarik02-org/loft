import type { ModelCatalog } from "@loft/plugin/server/ModelCatalog";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Freshness } from "../ModelsDevRpcs.ts";

/** What models.dev says of models: as it came with Loft, and what was read since. */
export class ModelsDev extends Context.Service<
  ModelsDev,
  {
    readonly catalog: ModelCatalog;
    readonly freshness: Effect.Effect<Freshness>;
    /** Whether it is asked again by itself, about once a day. */
    readonly turn: (isOn: boolean) => Effect.Effect<void>;
    /** Asks now. What came of it is in `freshness`. */
    readonly refresh: Effect.Effect<void>;
  }
>()("@loft/plugin-models-dev/server/ModelsDev") {}
