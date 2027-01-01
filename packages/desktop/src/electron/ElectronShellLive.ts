import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { shell } from "electron";

import { ElectronShell } from "./ElectronShell.ts";

export const ElectronShellLive = Layer.succeed(
  ElectronShell,
  ElectronShell.of({
    // BOUNDARY: Never fall back to opening an external address inside the Loft window.
    openOutside: (address) => Effect.ignore(Effect.tryPromise(() => shell.openExternal(address))),
    // BOUNDARY: Only the system viewer may open the file; leave it on disk if no viewer starts.
    openFile: (path) => Effect.ignore(Effect.tryPromise(() => shell.openPath(path))),
  }),
);
