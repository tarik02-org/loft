import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import { InTransaction } from "./statements.ts";

// A message to an agent is prepared by many who know nothing of each other, and most of them ask how its project is
// equipped. Each such question takes a few trips to the database, one after another. Within a moment only the first one
// goes there. It is no cache: who has a moment ends it before anything that could take long, such as a person or a model.

/** Stands for the answers of one moment. There is none outside of it, also for what was forked there and goes on. */
const NONE: { readonly answers: object | undefined } = { answers: undefined };
const Current = Context.Reference("@loft/database/Moment", { defaultValue: () => NONE });

/** For what decides whether something may be done: that is never answered by what was so a moment ago. */
export const askedAnew: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R> = Effect.provideService(
  Current,
  NONE,
);

export interface Moment {
  /** What is asked again in here is as it was the first time. One at a time, and what comes later still knows it. */
  readonly within: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  /** Things may have changed: from now on all is asked anew. */
  readonly pass: () => void;
}

export const makeMoment = (): Moment => {
  let now = {};
  const current: { answers: object | undefined } = { answers: undefined };
  return {
    within: (effect) =>
      Effect.suspend(() => {
        current.answers = now;
        return Effect.provideService(effect, Current, current);
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            current.answers = undefined;
          }),
        ),
      ),
    pass: () => {
      now = {};
    },
  };
};

/** Whether what is asked now is kept for others who ask the same soon. */
export const isInMoment = Effect.gen(function* () {
  return (yield* Current).answers !== undefined && !(yield* InTransaction);
});

/** Asks only once in a moment for each key. In a transaction always, as that may be what changes the answer. */
export const oncePerMoment = <Key, A extends object, E, R>(
  ask: (key: Key) => Effect.Effect<A, E, R>,
): ((key: Key) => Effect.Effect<A, E, R>) => {
  const moments = new WeakMap<object, Map<Key, A>>();
  return Effect.fnUntraced(function* (key: Key) {
    const { answers } = yield* Current;
    if (answers === undefined || !(yield* isInMoment)) {
      return yield* ask(key);
    }
    const known = moments.get(answers) ?? new Map<Key, A>();
    moments.set(answers, known);
    const before = known.get(key);
    if (before !== undefined) {
      return before;
    }
    const answer = yield* ask(key);
    known.set(key, answer);
    return answer;
  });
};
