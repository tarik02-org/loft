import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { shell } from "electron";

import { ElectronShell } from "./ElectronShell.ts";

const openOutside = Effect.fn("ElectronShell.openOutside")((address: string) =>
  // BOUNDARY: Never fall back to opening an external address inside the Loft window.
  Effect.ignore(Effect.tryPromise(() => shell.openExternal(address))),
);

const openFile = Effect.fn("ElectronShell.openFile")((path: string) =>
  // BOUNDARY: Only the system viewer may open the file; leave it on disk if no viewer starts.
  Effect.ignore(Effect.tryPromise(() => shell.openPath(path))),
);

export const ElectronShellLive = Layer.succeed(ElectronShell, ElectronShell.of({ openOutside, openFile }));
