import * as Effect from "effect/Effect";

import { orTell } from "../client/tell.ts";
import { Stopped } from "./Stopped.ts";
import type { Teller } from "./Teller.ts";

/** Runs what a person has started. It cannot fail, but it can break. */
export const started = <A, Needs>(
  effect: Effect.Effect<A, never, Needs>,
  stopped: Effect.Effect<void> = Effect.never,
): Effect.Effect<A | void, never, Needs | Teller> =>
  Effect.raceFirst(effect, stopped).pipe(Effect.provideService(Stopped, { stopped }), orTell("Something went wrong"));
