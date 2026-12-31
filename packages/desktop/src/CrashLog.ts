import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { ProcessGone } from "./electron/ElectronApp.ts";

/** The processes of the program that have crashed, a line of JSON for each, in `crashes.log`. */
export class CrashLog extends Context.Service<
  CrashLog,
  {
    /** Writes it down, unless the process ended as it should. Once begun, it is written before the shell ends. */
    readonly add: (gone: ProcessGone) => Effect.Effect<void>;
  }
>()("@loft/desktop/CrashLog") {}
