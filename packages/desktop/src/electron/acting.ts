import type { ShellDoing } from "@loft/domain/Shell";
import * as Effect from "effect/Effect";
import { app, BrowserWindow, WebContentsView } from "electron";
import type { WebContents } from "electron";

import { reload } from "./reload.ts";

/** How much larger or smaller all gets with one step. */
const STEP = 0.5;

const contentsOf = (window: Electron.BaseWindow): WebContents | undefined => {
  if (window instanceof BrowserWindow) {
    return window.webContents;
  }
  const child = window.contentView.children.find((view) => view instanceof WebContentsView);
  return child === undefined || child.webContents.isDestroyed() ? undefined : child.webContents;
};

/** Does what the person has chosen in the menu, to a window and its page. */
export const act = (doing: ShellDoing, window: Electron.BaseWindow | undefined): Effect.Effect<void> =>
  Effect.suspend(() => {
    if (doing === "about") {
      app.showAboutPanel();
      return Effect.void;
    }
    if (doing === "quit") {
      app.quit();
      return Effect.void;
    }
    if (window === undefined || window.isDestroyed()) {
      return Effect.void;
    }
    const contents = contentsOf(window);
    if (doing === "reload" || doing === "forceReload") {
      // The usual one would load the explanation again, and not the page that it is for.
      return contents === undefined ? Effect.void : reload(contents, doing === "forceReload");
    }
    switch (doing) {
      case "closeWindow":
        window.close();
        break;
      case "minimize":
        window.minimize();
        break;
      case "fullScreen":
        window.setFullScreen(!window.isFullScreen());
        break;
      case "undo":
        contents?.undo();
        break;
      case "redo":
        contents?.redo();
        break;
      case "cut":
        contents?.cut();
        break;
      case "copy":
        contents?.copy();
        break;
      case "paste":
        contents?.paste();
        break;
      case "pastePlain":
        contents?.pasteAndMatchStyle();
        break;
      case "selectAll":
        contents?.selectAll();
        break;
      case "actualSize":
        contents?.setZoomLevel(0);
        break;
      case "zoomIn":
        contents?.setZoomLevel(contents.getZoomLevel() + STEP);
        break;
      case "zoomOut":
        contents?.setZoomLevel(contents.getZoomLevel() - STEP);
        break;
      case "devTools":
        contents?.toggleDevTools();
        break;
      // These are the shell's own.
      case "newWindow":
      case "licenses":
        break;
    }
    return Effect.void;
  });
