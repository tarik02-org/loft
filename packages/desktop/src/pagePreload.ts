import type { Json } from "effect/Schema";
import { contextBridge, ipcRenderer } from "electron";
import type { IpcRendererEvent } from "electron";

import { asks, LOCAL_STEP, SHOWN_CHANGED } from "./channels.ts";

let heedShown: (() => void) | undefined;
/** It may be told before the page has drawn what it was told first. */
let wasMissed = false;
ipcRenderer.on(SHOWN_CHANGED, () => {
  if (heedShown === undefined) {
    wasMissed = true;
  } else {
    heedShown();
  }
});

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
  heedShown: (heed: () => void) => {
    heedShown = heed;
    if (wasMissed) {
      wasMissed = false;
      heed();
    }
    return () => {
      heedShown = undefined;
    };
  },
});
