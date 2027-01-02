import { EngineId } from "@loft/domain/Engine";
import type { PluginId, PluginSetup } from "@loft/domain/Plugin";
import { SetupFailed } from "@loft/plugin/server/Setup";
import type { Setup } from "@loft/plugin/server/Setup";
import * as ErrorText from "@loft/utils/ErrorText";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { Engines } from "../engines/Engines.ts";

/** What failed at night is there in the morning, also if nobody looked. */
const TRIED_AGAIN = Duration.hours(1);
/** Every page is told of each step. */
const STEPS = 20;

/** What plugins get before they can do their work, and how far that is on this server. */
export const makeSetups = Effect.fn("makeSetups")(function* () {
  const engines = yield* Engines;
  const all = yield* SubscriptionRef.make<ReadonlyMap<PluginId, PluginSetup>>(new Map());
  /** Those that failed, and wait for somebody to say so. */
  const waiting = new Map<PluginId, Deferred.Deferred<void>>();

  const say = (id: PluginId, setup: PluginSetup | undefined) =>
    SubscriptionRef.updateSome(all, (before) => {
      if (Equal.equals(before.get(id), setup)) {
        return Option.none();
      }
      const others = [...before].filter(([other]) => other !== id);
      return Option.some(new Map(setup === undefined ? others : [...others, [id, setup] as const]));
    });

  const getting = (id: PluginId) => (part: number) =>
    say(id, { _tag: "Getting", part: Math.floor(part * STEPS) / STEPS });

  return {
    all: SubscriptionRef.changes(all),
    /** Has one that failed tried once more. */
    again: (id: PluginId) =>
      Effect.suspend(() => {
        const asked = waiting.get(id);
        return asked === undefined ? Effect.void : Effect.asVoid(Deferred.succeed(asked, undefined));
      }),
    of: (id: PluginId): Setup["Service"] => ({
      run: Effect.fnUntraced(
        function* (work) {
          for (;;) {
            yield* getting(id)(0);
            const done = yield* Effect.suspend(() => work(getting(id))).pipe(
              Effect.catchDefect((defect) => Effect.fail(new SetupFailed({ detail: ErrorText.of(defect) }))),
              Effect.result,
              (whole) => engines.whileComing(EngineId.make(id), whole),
            );
            if (Result.isSuccess(done)) {
              return;
            }
            yield* Effect.logWarning("A plugin did not get its program", { plugin: id, error: done.failure });
            const asked = yield* Deferred.make<void>();
            waiting.set(id, asked);
            yield* say(id, { _tag: "Failed", detail: done.failure.detail });
            yield* Effect.timeoutOption(Deferred.await(asked), TRIED_AGAIN);
            waiting.delete(id);
          }
        },
        Effect.ensuring(
          Effect.andThen(
            Effect.sync(() => waiting.delete(id)),
            say(id, undefined),
          ),
        ),
      ),
    }),
  };
});
