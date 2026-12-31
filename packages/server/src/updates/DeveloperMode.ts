import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** Whether agents may put builds of their own in the place of Loft. */
export class DeveloperMode extends Context.Service<
  DeveloperMode,
  {
    /** As this server knows it: whichever server is told of a change tells all others. */
    readonly isOn: Effect.Effect<boolean>;
    readonly untilOff: Effect.Effect<void>;
    /** Whoever turns it on has to have shown before that it is them. */
    readonly turn: (isOn: boolean) => Effect.Effect<void>;
  }
>()("@loft/server/updates/DeveloperMode") {}
