import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/** Puts something into a map until the scope closes. Another one may have its place by then, and keeps it. */
export const putWhileOpen = <Key, Value>(
  all: Map<Key, Value>,
  key: Key,
  value: Value,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      all.set(key, value);
    }),
    () =>
      Effect.sync(() => {
        if (all.get(key) === value) {
          all.delete(key);
        }
      }),
  );
