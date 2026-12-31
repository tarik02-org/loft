import * as Effect from "effect/Effect";

import type { Reason } from "./Reason.ts";

/** What a press leads to, which a dialog waits for, and whose failure it shows. */
export type Answering<A = unknown> = Effect.Effect<A, Reason> | Promise<A>;

export const answered = <A>(answering: Answering<A>): Promise<A> =>
  Effect.isEffect(answering) ? Effect.runPromise(answering) : answering;

/** What the app has as a promise, for what goes on by effects. */
export const answerOf = <A>(ask: () => Answering<A>): Effect.Effect<A, Reason> =>
  Effect.suspend(() => {
    const answering = ask();
    return Effect.isEffect(answering)
      ? answering
      : // SAFETY: what the app rejects with is an error.
        Effect.tryPromise({ try: () => answering, catch: (reason) => reason as Reason });
  });

/** What is read from a form by a function that throws what is wrong in it. */
export const readBy = <A>(read: () => A): Effect.Effect<A, Reason> =>
  // SAFETY: these throw nothing but errors.
  Effect.try({ try: read, catch: (reason) => reason as Reason });

/** For a promise that nobody waits for, and which says itself what becomes of a failure. An effect would do nothing here. */
export const unheard = (_going: Promise<unknown> | undefined | void): void => undefined;
