import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import type { makeBoard } from "./board.ts";
import type { Numbers } from "./numbers.ts";

/**
 * All values there are, and from then on those that changed, each time with the number that it has. Of one that changes
 * often while somebody is slow to read, they get only the last. `meant` says which of some news is for them.
 */
export const watchValues = <News extends { readonly at: number }, Value, E, R>(
  board: ReturnType<typeof makeBoard<News>>,
  numbers: Numbers,
  all: Effect.Effect<ReadonlyArray<Value>, E, R>,
  keyOf: (value: Value) => string,
  meant: (news: News) => ReadonlyArray<Value>,
) =>
  Stream.unwrap(
    Effect.gen(function* () {
      // Before all are read, so nothing that is saved in between is missed.
      const { take } = yield* board.read<ReadonlyMap<string, { readonly at: number; readonly value: Value }>>(
        (piece, news) => {
          const values = meant(news);
          return values.length === 0
            ? piece
            : new Map([...(piece ?? []), ...values.map((value) => [keyOf(value), { at: news.at, value }] as const)]);
        },
      );
      const following = Stream.fromIterableEffectRepeat(
        Effect.map(take, (found) =>
          [...Map.groupBy(found.values(), ({ at }) => at)].map(([at, of]) => ({
            isAll: false,
            at,
            values: of.map(({ value }) => value),
          })),
        ),
      );
      const first = Effect.gen(function* () {
        const at = yield* numbers.next;
        return { isAll: true, at, values: yield* all };
      });
      return Stream.concat(Stream.fromEffect(first), following);
    }),
  );
