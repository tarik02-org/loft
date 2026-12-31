import type { Appearance, AppearanceChange } from "@loft/domain/Theme";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** How the app looks for its person, on all of their devices. */
export class Themes extends Context.Service<
  Themes,
  {
    readonly appearance: Effect.Effect<Appearance>;
    /** All of it or nothing. Answers with all there is after it. */
    readonly change: (change: AppearanceChange) => Effect.Effect<Appearance>;
  }
>()("@loft/server/themes/Themes") {}
