import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

/** A row that a person has set up for a connection. */
interface Row {
  readonly id: string;
  /** Goes up whenever they change something: then the connection is another one. */
  readonly version: number;
}

/**
 * Has a connection there for each of these rows, for as long as the row is there and the same. `put` adds it until its
 * scope closes, and says itself what went wrong: one that breaks does not keep the others from being there.
 */
export const putEach = Effect.fnUntraced(function* <One extends Row, R>(
  changes: Stream.Stream<ReadonlyArray<One>>,
  put: (row: One) => Effect.Effect<void, never, R | Scope.Scope>,
) {
  const own = yield* Effect.scope;
  const there = new Map<string, { readonly version: number; readonly scope: Scope.Closeable }>();
  yield* changes.pipe(
    Stream.runForEach(
      Effect.fnUntraced(function* (all) {
        for (const [id, { version, scope }] of there) {
          if (all.find((one) => one.id === id)?.version !== version) {
            there.delete(id);
            yield* Scope.close(scope, Exit.void);
          }
        }
        for (const row of all.filter(({ id }) => !there.has(id))) {
          const scope = yield* Scope.fork(own);
          there.set(row.id, { version: row.version, scope });
          // So whoever gives this a context of its own must not have a scope in it: that would be the one that counts.
          yield* Scope.provide(put(row), scope);
        }
      }),
    ),
    Effect.forkScoped,
  );
});
