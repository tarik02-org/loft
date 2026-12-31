import { Others } from "@loft/plugin/Others";
import { CraftPages } from "@loft/plugin-crafts/contract/CraftPages";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/** The pages that agents have made, for as long as the plugin that has them runs. */
export class Crafts extends Context.Service<
  Crafts,
  {
    /** Nothing while it does not. */
    readonly now: Effect.Effect<CraftPages["Service"] | undefined>;
  }
>()("@loft/plugin-portal/server/Crafts") {}

export const CraftsLive = Layer.effect(
  Crafts,
  Effect.gen(function* () {
    let pages: CraftPages["Service"] | undefined;
    yield* (yield* Others).follow(CraftPages, (given) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          pages = given;
        }),
        () =>
          Effect.sync(() => {
            pages = undefined;
          }),
      ),
    );
    return { now: Effect.sync(() => pages) };
  }),
);
