import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { shell } from "electron";

import { ElectronShell } from "./ElectronShell.ts";

export const ElectronShellLive = Layer.succeed(
  ElectronShell,
  ElectronShell.of({
    openOutside: (address) => Effect.ignore(Effect.tryPromise(() => shell.openExternal(address))),
    openFile: (path) => Effect.ignore(Effect.tryPromise(() => shell.openPath(path))),
  }),
);
