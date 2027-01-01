import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/** Puts something into a map until the scope closes. Another one may have its place by then, and keeps it. */
export const putWhileOpen = <Key, Value>(
  all: Map<Key, Value>,
  key: Key,
  value: Value,
  check?: (value: Value) => void,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      check?.(value);
      all.set(key, value);
    }),
    () =>
      Effect.sync(() => {
        if (all.get(key) === value) {
          all.delete(key);
        }
      }),
  );

export const make = <Value, Key = Value>(key: (value: Value) => Key, check?: (value: Value) => void) => {
  const entries = new Map<Key, Value>();
  const all = () => [...entries.values()];
  const register = (value: Value) => putWhileOpen(entries, key(value), value, check);
  const each = (tell: (one: Value) => Effect.Effect<void>) =>
    Effect.suspend(() => Effect.forEach(all(), tell, { discard: true }));
  return { register, all, each, get: (id: Key) => entries.get(id), has: (id: Key) => entries.has(id) };
};

export const set = <A>(check?: (value: A) => void) => make<A>((one) => one, check);
