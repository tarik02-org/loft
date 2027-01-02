import { makeHeard } from "@loft/plugin-usage/contract/heard";
import { Limits } from "@loft/plugin-usage/contract/Limits";
import { signInsOf } from "@loft/plugin-usage/contract/signIns";
import { whileThere } from "@loft/plugin/Others";
import type { EngineFailed } from "@loft/engine/Engine";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";

import { KIND } from "./claudeCode.ts";
import type { ClaudeCode } from "./claudeCode.ts";
import { limitsAsked, limitsTold, whyNoLimits } from "./limitsSaid.ts";
import type { LimitInfo } from "./said.ts";

interface Heard {
  readonly harness: string;
  readonly info: LimitInfo;
}

/** Asks a program what is used of the plan, in its own form. */
type AsksUsage = Effect.Effect<unknown, EngineFailed>;

/** What the programs that run for a sign-in know of its plan. */
export interface Plans {
  /** A program runs for this one, until the scope closes. */
  readonly runs: (harness: string, usage: AsksUsage) => Effect.Effect<void, never, Scope.Scope>;
  /** One of them has said something of a limit. */
  readonly said: (harness: string, info: LimitInfo) => void;
}

export const makePlans = Effect.fn("makePlans")(() =>
  Effect.sync(() => {
    const running = new Map<string, ReadonlySet<AsksUsage>>();
    const heard = makeHeard<Heard>();
    const change = (harness: string, next: (all: ReadonlySet<AsksUsage>) => ReadonlySet<AsksUsage>) =>
      Effect.sync(() => {
        running.set(harness, next(running.get(harness) ?? new Set()));
      });

    const plans: Plans = {
      runs: (harness, usage) =>
        Effect.acquireRelease(
          change(harness, (all) => new Set([...all, usage])),
          () => change(harness, (all) => new Set([...all].filter((one) => one !== usage))),
        ),
      said: (harness, info) => {
        heard.tell({ harness, info });
      },
    };

    /** Tells the plugin that shows limits, for as long as that runs. */
    const telling = ({ usageAt }: Pick<ClaudeCode, "usageAt">) =>
      whileThere(
        Limits,
        Layer.effectDiscard(
          Effect.gen(function* () {
            const limits = yield* Limits;
            const { named, source } = yield* signInsOf(KIND);

            yield* heard.listening(({ harness, info }) =>
              Effect.flatMap(named(harness), (one) =>
                one === undefined ? Effect.void : limits.told(harness, limitsTold(info, one.models)),
              ),
            );
            yield* Limits.put(
              source(
                Effect.fnUntraced(function* ({ name, models, ...place }, starts) {
                  const [first] = running.get(name) ?? [];
                  if (first === undefined && !starts) {
                    return undefined;
                  }
                  const said = yield* first ?? usageAt(place);
                  const all = said === undefined ? undefined : limitsAsked(said, models);
                  if (all === undefined || all.length === 0) {
                    const why = said === undefined ? "It is not on its host yet" : whyNoLimits(said);
                    yield* Effect.logInfo("Claude Code did not say how much is left", { harness: name, why });
                  }
                  return all;
                }),
              ),
            );
          }),
        ),
      );

    return { plans, telling };
  }),
);
