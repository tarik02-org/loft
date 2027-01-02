import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { AttemptStore } from "./AttemptStore.ts";
import type { Full } from "./AttemptStore.ts";

const keyOf = (at: string, who: string) => `${at} ${who}`;

/** `AttemptStore` in memory. */
export const AttemptStoreTest = Layer.sync(AttemptStore, () => {
  const own = new Map<string, number>();
  const all = new Map<string, number>();

  const change = Effect.fn("AttemptStore.change")(function* <E>(
    at: string,
    who: string,
    next: (full: Full) => Effect.Effect<Full, E>,
  ) {
    const full = yield* next({ own: own.get(keyOf(at, who)) ?? 0, all: all.get(at) ?? 0 });
    own.set(keyOf(at, who), full.own);
    all.set(at, full.all);
  });

  const forget = Effect.fn("AttemptStore.forget")((at: string, who: string) =>
    Effect.sync(() => {
      own.delete(keyOf(at, who));
    }),
  );

  return AttemptStore.of({ change, forget });
});
