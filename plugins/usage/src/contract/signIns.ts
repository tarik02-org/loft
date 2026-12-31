import type { HarnessKindId, HarnessModel } from "@loft/domain/Harness";
import { PluginId } from "@loft/domain/Plugin";
import { PROVIDERS } from "@loft/domain/TurnedOff";
import type { HarnessPlace } from "@loft/plugin/server/Harnesses";
import { Harnesses } from "@loft/plugin/server/Harnesses";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import * as Effect from "effect/Effect";

import type { LimitSource, UsageLimit } from "./Limits.ts";

/** A sign-in whose host is there. */
interface SignIn extends HarnessPlace {
  readonly name: string;
  readonly models: ReadonlyArray<HarnessModel>;
}

/** The sign-ins to one program that a person has not turned off, for a plugin that knows how to ask it for limits. */
export const signInsOf = Effect.fnUntraced(function* (kind: HarnessKindId) {
  const { there } = yield* Harnesses;
  const { has } = yield* TurnedOff;
  const all = Effect.flatMap(there, (harnesses) =>
    Effect.filter(
      harnesses.filter((one) => one.kind === kind),
      ({ name }) => Effect.map(has(name, PluginId.make(PROVIDERS)), (isOff) => !isOff),
    ),
  );
  const named = (harness: string) => Effect.map(all, (own) => own.find(({ name }) => name === harness));

  return {
    named,
    /** What a program does not say is in the log, and is no failure: nobody can do anything about it. */
    source: <E>(
      ask: (one: SignIn, starts: boolean) => Effect.Effect<ReadonlyArray<UsageLimit> | undefined, E>,
    ): LimitSource => ({
      providers: Effect.map(all, (own) =>
        own.filter(({ environment }) => environment !== null).map(({ name }) => name),
      ),
      ask: Effect.fn("signIns.ask")(function* (harness: string, starts: boolean) {
        const one = yield* named(harness);
        if (one === undefined || one.environment === null) {
          return undefined;
        }
        return yield* ask({ ...one, environment: one.environment }, starts).pipe(
          Effect.tapError((error) => Effect.logInfo("A program did not say how much is left", { harness, error })),
          Effect.orElseSucceed(() => undefined),
        );
      }),
    }),
  };
});
