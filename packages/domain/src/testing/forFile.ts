import { beforeAll } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";

/**
 * What a file of tests has from its first line to its last test, such as what stands in for a service. A module can only
 * wait for a promise, so this is the one place where an effect becomes one.
 */
export const forFile = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>): Promise<A> => {
  const scope = Scope.makeUnsafe();
  // Its end is that of the hook, which is after the last test.
  beforeAll(() => Effect.addFinalizer(() => Scope.close(scope, Exit.void)));
  return Effect.runPromise(Scope.provide(effect, scope));
};

/** Why something failed, in words, which it has to. */
export const failureOf = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(Effect.sandbox(effect)), Cause.pretty);
