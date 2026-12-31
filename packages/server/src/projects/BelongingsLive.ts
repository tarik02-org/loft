import type { PluginBelongings } from "@loft/plugin/server/Belongings";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Belongings } from "./Belongings.ts";

export const BelongingsLive = Layer.sync(Belongings, () => {
  const known = new Set<PluginBelongings>();
  return Belongings.of({
    register: (belongings) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          known.add(belongings);
        }),
        () => Effect.sync(() => known.delete(belongings)),
      ),
    of: Effect.fn("Belongings.of")((ids) =>
      Effect.map(
        Effect.forEach([...known], ({ of, one, several }) =>
          Effect.map(of(ids), (kept) =>
            kept.flatMap((some) => (some.count === 0 ? [] : [Object.assign({ one, several }, some)])),
          ),
        ),
        (all) => all.flat(),
      ),
    ),
  });
});
