import { partsOf } from "@loft/domain/Model";
import type { ModelId } from "@loft/domain/Model";
import type { EnvironmentUnavailable } from "@loft/domain/Environment";
import type { SetupFailed } from "@loft/plugin/server/Setup";
import { makeHarnessPlaces } from "@loft/plugin/server/HarnessSessions";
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
  const { placed: findPlace, keeperOf } = yield* makeHarnessPlaces(KIND);
  const placed = (harness: string) =>
    Effect.catchTag(findPlace(harness), "Unreached", ({ reason }) => new Unreached({ reason, isUnable: true }));

  return {
    keeperOf,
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
          const found = yield* Effect.catchTag(
            claudeCode.ready(place),
            ["EnvironmentUnavailable", "SetupFailed"],
            away,
          );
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
