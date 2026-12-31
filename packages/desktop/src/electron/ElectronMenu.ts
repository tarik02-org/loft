import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/** The menu of the program. Those of a window's texts come with `ElectronWindow`. */
export class ElectronMenu extends Context.Service<
  ElectronMenu,
  {
    /** Shows it, with the entries that are not the system's. */
    readonly show: (entries: {
      readonly otherServer: Effect.Effect<void>;
      readonly licenses: Effect.Effect<void>;
    }) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@loft/desktop/electron/ElectronMenu") {}
