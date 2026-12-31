import type { Json } from "effect/Schema";
import { contextBridge, ipcRenderer } from "electron";

import { asks } from "./channels.ts";

// The bridge passes only plain values, functions and what `invoke` gives back, so no Effect can be made here. The page
// makes one of it at once, in `pages/shell.ts`.
contextBridge.exposeInMainWorld("loftPages", {
  ask: (name: string, input: Json) => ipcRenderer.invoke(asks(name), input),
});
