import { partsOf } from "@loft/domain/Model";
import type { ModelId } from "@loft/domain/Model";
import type { EnvironmentUnavailable } from "@loft/domain/Environment";
import type { SetupFailed } from "@loft/plugin/server/Setup";
import { Harnesses } from "@loft/plugin/server/Harnesses";
import * as Effect from "effect/Effect";

import type { Place, Reached } from "./Place.ts";
import { Unreached } from "./Place.ts";
import { KIND } from "./claudeCode.ts";
import type { ClaudeCode } from "./claudeCode.ts";
import type { Plans } from "./askingPlans.ts";
import { environmentOf } from "./isolation.ts";

const away = ({ message }: EnvironmentUnavailable | SetupFailed) => new Unreached({ reason: message, isUnable: true });

/** On machines where somebody has signed in to Claude Code, with the models of their account. */
export const makeOnHosts = Effect.fnUntraced(function* ({
  claudeCode,
  app,
  plans,
}: {
  readonly claudeCode: ClaudeCode;
  readonly app: string;
  readonly plans: Plans;
}) {
  const { there } = yield* Harnesses;
  const named = Effect.fnUntraced(function* (harness: string) {
    return (yield* there).find(({ name, kind }) => name === harness && kind === KIND);
  });
  const placed = Effect.fnUntraced(function* (harness: string) {
    const one = yield* named(harness);
    if (one === undefined || one.environment === null) {
      return yield* new Unreached({ reason: `The server of ${harness} no longer exists.`, isUnable: true });
    }
    const { environment, folder, program, version, given } = one;
    return { environment, folder, program, version, given };
  });
  return {
    keeperOf: (model: ModelId) => Effect.map(named(partsOf(model).provider), (one) => one?.name),
    reach: Effect.fnUntraced(function* (model: ModelId) {
      const { provider, name: modelId } = partsOf(model);
      const place = yield* placed(provider);
      const host = place.environment.name;
      return {
        provider,
        modelId,
        account: { harness: provider, host },
        plan: {
          runs: (usage) => plans.runs(provider, usage),
          said: (info) => {
            plans.said(provider, info);
          },
        },
        seat: Effect.fnUntraced(function* (launch, onStderr) {
          // The first one after an update of Loft may wait here for the program that comes with it.
          const found = yield* Effect.mapError(claudeCode.ready(place), away);
          return yield* claudeCode.seat(place, found, environmentOf(launch, app), onStderr);
        }),
      } satisfies Reached;
    }),
    forget: Effect.fnUntraced(
      function* (harness: string, native: string) {
        yield* claudeCode.forget(yield* placed(harness), native);
      },
      Effect.ignore({ log: "Info", message: "Claude Code keeps a session that Loft has forgotten" }),
    ),
  } satisfies Place;
});
