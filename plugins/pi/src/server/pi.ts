import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/chord/context";
import type { Context as PiContext } from "@earendil-works/chord/context";
import type * as Context from "effect/Context";
import { EngineFailed } from "@loft/engine/Engine";
import * as Effect from "effect/Effect";

/**
 * Where Effect and Pi meet, and nowhere else. What must survive a restart (the agent loop, its history, retries of the
 * model) is Pi's; live resources are Effect's. So nothing here retries: Pi would not know of it.
 */

/** Runs a Pi operation. Interrupting the fiber aborts it in Pi. */
export const fromPi = <A>(operation: string, run: (context: PiContext) => Promise<A>): Effect.Effect<A, EngineFailed> =>
  Effect.tryPromise({
    try: (signal) => run(withAbortSignal(signal, BACKGROUND_CONTEXT)),
    catch: (cause) => new EngineFailed({ operation, cause }),
  });

/** Runs an effect for Pi. Aborting Pi's context interrupts it. */
export const toPi =
  <R>(services: Context.Context<R>) =>
  <A, E>(effect: Effect.Effect<A, E, R>, context: PiContext): Promise<A> =>
    Effect.runPromiseWith(services)(effect, context.abortSignal === undefined ? {} : { signal: context.abortSignal });
