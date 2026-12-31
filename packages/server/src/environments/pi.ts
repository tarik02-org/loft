import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/chord/context";
import type { Context as PiContext } from "@earendil-works/chord/context";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

// Where Effect and Pi's environments meet. They have nothing to do with Pi as an engine.

class PiFailed extends Schema.TaggedError<PiFailed>()("PiFailed", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {}

/** Runs an operation of Pi. Interrupting the fiber aborts it there. */
export const fromPi = <A>(operation: string, run: (context: PiContext) => Promise<A>): Effect.Effect<A, PiFailed> =>
  Effect.tryPromise({
    try: (signal) => run(withAbortSignal(signal, BACKGROUND_CONTEXT)),
    catch: (cause) => new PiFailed({ operation, cause }),
  });

/** Runs an effect for Pi. Aborting Pi's context interrupts it. */
export const toPi =
  <R>(services: Context.Context<R>) =>
  <A, E>(effect: Effect.Effect<A, E, R>, context: PiContext): Promise<A> =>
    Effect.runPromiseWith(services)(effect, context.abortSignal === undefined ? {} : { signal: context.abortSignal });
