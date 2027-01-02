import type { Fallback, ProfileId } from "@loft/domain/Profile";
import * as Effect from "effect/Effect";

import { PluginRegistry } from "../registry/PluginRegistry.ts";
import type { Choice } from "./Profiles.ts";

/** Which of several targets that can be used a new thread gets. */
export const makeBalancing = Effect.fn("makeBalancing")(function* () {
  const { balancers } = yield* PluginRegistry;
  const cursors = new Map<ProfileId, number>();

  const byTurns = (profile: ProfileId, targets: ReadonlyArray<Choice>) =>
    Effect.sync(() => {
      const index = (cursors.get(profile) ?? 0) % targets.length;
      cursors.set(profile, index + 1);
      return targets[index];
    });

  const byWhatIsLeft = Effect.fnUntraced(function* (targets: ReadonlyArray<Choice>) {
    const models = targets.map(({ model }) => model);
    for (const { plugin, run } of balancers.all()) {
      const index = yield* Effect.suspend(() => run(models)).pipe(
        Effect.catchDefect((defect) =>
          Effect.as(Effect.logError("A plugin that balances models broke", { plugin, defect }), undefined),
        ),
      );
      if (index !== undefined && targets[index] !== undefined) {
        return targets[index];
      }
    }
    return undefined;
  });

  const pick = Effect.fnUntraced(function* (
    profile: ProfileId,
    strategy: Fallback["strategy"],
    targets: ReadonlyArray<Choice>,
  ) {
    if (strategy === "failover" || targets.length < 2) {
      return targets[0];
    }
    const most = strategy === "mostLeft" ? yield* byWhatIsLeft(targets) : undefined;
    return most ?? (yield* byTurns(profile, targets));
  });

  const forget = (profile: ProfileId) => Effect.sync(() => void cursors.delete(profile));

  return { pick, forget };
});
