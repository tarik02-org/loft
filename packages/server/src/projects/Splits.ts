import type { FollowsSplit, Split } from "@loft/plugin/server/ProjectSplits";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";

/** Tells plugins of a thread that becomes a project of its own. */
export class Splits extends Context.Service<
  Splits,
  {
    /** Within the transaction that does the rest. */
    readonly tell: (split: Split) => Effect.Effect<void>;
    /** Until the scope closes. */
    readonly register: (one: FollowsSplit) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@loft/server/projects/Splits") {}

export const SplitsLive = Layer.sync(Splits, () => {
  const all = new Set<FollowsSplit>();
  return Splits.of({
    tell: (split) => Effect.suspend(() => Effect.forEach([...all], (follow) => follow(split), { discard: true })),
    register: (one) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          all.add(one);
        }),
        () => Effect.sync(() => all.delete(one)),
      ),
  });
});
