import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { Auth } from "../auth/Auth.ts";
import { Changes } from "../changes/Changes.ts";
import { TurnedOff } from "../equipment/TurnedOff.ts";

/** Ends here what goes on for somebody who was signed out by another server, or whose access was turned off. */
export const signOuts = Layer.effectDiscard(
  Effect.gen(function* () {
    const { look } = yield* Auth;
    const { next } = yield* (yield* Changes).signals;
    yield* Stream.runForEach((yield* TurnedOff).changes, () => look).pipe(Effect.forkScoped);
    yield* next.pipe(
      Effect.flatMap(({ kind }) => (kind === "signedOut" ? look : Effect.void)),
      Effect.forever,
      Effect.forkScoped,
    );
  }),
);
