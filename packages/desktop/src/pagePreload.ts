import type { Json } from "effect/Schema";
import { contextBridge, ipcRenderer } from "electron";
import type { IpcRendererEvent } from "electron";

import { asks, LOCAL_STEP } from "./channels.ts";

// The bridge passes only plain values, functions and what `invoke` gives back, so no Effect can be made here. The page
// makes one of it at once, in `pages/shell.ts`.
contextBridge.exposeInMainWorld("loftPages", {
  ask: (name: string, input: Json) => ipcRenderer.invoke(asks(name), input),
  heedLocalStep: (heed: (step: Json) => void) => {
    const hear = (_event: IpcRendererEvent, step: Json) => {
      heed(step);
    };
    ipcRenderer.on(LOCAL_STEP, hear);
    return () => {
      ipcRenderer.off(LOCAL_STEP, hear);
    };
  },
});
