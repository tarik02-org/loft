import * as Effect from "effect/Effect";

import { ModelsDevRpcs } from "../ModelsDevRpcs.ts";
import { ModelsDev } from "./ModelsDev.ts";

/** What the app is answered. */
export const handlers = ModelsDevRpcs.toLayer(
  Effect.gen(function* () {
    const { freshness, turn, refresh } = yield* ModelsDev;
    return ModelsDevRpcs.of({
      freshness: () => freshness,
      turn: ({ isOn }) => turn(isOn),
      refresh: () => refresh,
    });
  }),
);
