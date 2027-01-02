import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { AttemptStore } from "./AttemptStore.ts";

/** `AttemptStore` in memory. */
export const AttemptStoreTest = Layer.sync(AttemptStore, () => {
  const own = new Map<string, number>();
  const all = new Map<string, number>();
  const keyOf = (at: string, who: string) => `${at} ${who}`;

  return AttemptStore.of({
    change: (at, who, next) =>
      Effect.map(next({ own: own.get(keyOf(at, who)) ?? 0, all: all.get(at) ?? 0 }), (full) => {
        own.set(keyOf(at, who), full.own);
        all.set(at, full.all);
      }),
    forget: (at, who) =>
      Effect.sync(() => {
        own.delete(keyOf(at, who));
      }),
  });
});
