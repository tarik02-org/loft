import type { FollowsSpending } from "@loft/plugin/server/Spending";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";

/** Tells plugins what is spent. What is known of it here is in `turns.usage` and `threads.side_used`. */
export class Spendings extends Context.Service<
  Spendings,
  FollowsSpending & {
    /** Until the scope closes. */
    readonly register: (one: FollowsSpending) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@loft/server/history/Spendings") {}

export const SpendingsLive = Layer.sync(Spendings, () => {
  const all = new Set<FollowsSpending>();
  const each = (tell: (one: FollowsSpending) => Effect.Effect<void>) =>
    Effect.suspend(() => Effect.forEach([...all], tell, { discard: true }));
  return Spendings.of({
    used: (used) => each((one) => one.used(used)),
    passedOn: (from, to) => each((one) => one.passedOn(from, to)),
    register: (one) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          all.add(one);
        }),
        () => Effect.sync(() => all.delete(one)),
      ),
  });
});
