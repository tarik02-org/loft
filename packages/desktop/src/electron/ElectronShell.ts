import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** The system around the program. */
export class ElectronShell extends Context.Service<
  ElectronShell,
  {
    /** Has the system open an address. It may have nothing that does, and says so to nobody. */
    readonly openOutside: (address: string) => Effect.Effect<void>;
    /** The same with a file. */
    readonly openFile: (path: string) => Effect.Effect<void>;
  }
>()("@loft/desktop/electron/ElectronShell") {}
