import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export interface TrayOptions {
  /** Pressed, or chosen in its menu. */
  readonly onOpen: Effect.Effect<void>;
  readonly onQuit: Effect.Effect<void>;
}

/** The sign of the program where the system has those that go on without a window. There is one at most. */
export class ElectronTray extends Context.Service<
  ElectronTray,
  {
    readonly show: (options: TrayOptions) => Effect.Effect<void>;
    readonly hide: Effect.Effect<void>;
  }
>()("@loft/desktop/electron/ElectronTray") {}
