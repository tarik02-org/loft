import type { Model } from "@loft/domain/Model";
import { fallbackOf } from "@loft/domain/Profile";
import type { Profile, SaveProfile, Setup } from "@loft/domain/Profile";
import type { Resolved } from "@loft/domain/Settings";
import { enginesFor, hindranceOf } from "@loft/domain/whoRuns";
import * as Effect from "effect/Effect";

import type { ThreadChoice } from "../history/ThreadStore.ts";
import { Harnesses } from "../providers/Harnesses.ts";
import { ProviderHealth } from "../providers/ProviderHealth.ts";
import type { Choice } from "./Profiles.ts";

export interface Known {
  readonly settings: Resolved;
  readonly models: ReadonlyArray<Model>;
}

export const setupOf = ({ name, compactAt, maxSteps, handover, options }: SaveProfile): Setup => ({
  profile: name,
  compactAt,
  maxSteps,
  ...(handover === undefined ? {} : { handover }),
  options,
});

export const primary = (profile: Profile, pool = profile) => ({
  model: profile.model,
  engine: profile.engine,
  effort: profile.effort,
  ...(profile.speed === undefined ? {} : { speed: profile.speed }),
  context: null,
  cache: null,
  profileId: pool.id,
  setup: { ...setupOf(profile), profile: pool.name },
});

/** A target contributes its setup, but the thread stays in the pool it was given. */
export const poolOf = (pool: Profile, all: ReadonlyArray<Profile>, { settings, models }: Known) => {
  const first = primary(pool);
  const order: Array<Choice> = [first];
  const fallback = fallbackOf(pool);
  if (fallback._tag !== "Pool") {
    return order;
  }
  for (const target of fallback.targets) {
    if (typeof target !== "string") {
      const profile = all.find(({ id }) => id === target.profile);
      if (profile !== undefined) {
        order.push(primary(profile, pool));
      }
      continue;
    }
    const [engine] = enginesFor(settings, models, target, pool.engine);
    if (engine !== undefined) {
      const setup = engine === pool.engine ? first.setup : { ...first.setup, options: {} };
      order.push({ ...first, model: target, engine, setup });
    }
  }
  return order;
};

export const makeEligibility = Effect.fn("makeEligibility")(function* () {
  const health = yield* ProviderHealth;
  const harnesses = yield* Harnesses;
  return Effect.fnUntraced(function* ({ settings, models }: Known, from?: Pick<ThreadChoice, "model" | "engine">) {
    const harness = from === undefined ? undefined : yield* harnesses.behind(from.model);
    return Effect.fnUntraced(function* (next: ThreadChoice) {
      if (
        !models.some(({ id, engine }) => id === next.model && engine === next.engine) ||
        hindranceOf(settings, models, next) !== undefined ||
        (yield* health.blocked(next.model)) !== undefined
      ) {
        return undefined;
      }
      const handoff =
        from !== undefined && (next.engine !== from.engine || (yield* harnesses.behind(next.model)) !== harness);
      return settings.failover.allowHarnessSwitch || !handoff ? { handoff } : undefined;
    });
  });
});
