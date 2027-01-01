import * as Effect from "effect/Effect";
import type { WebContents } from "electron";

import { explainedBy } from "../explanation.ts";

/** Loads an address. If it does not come, `did-fail-load` tells why. */
export const load = (contents: WebContents, address: string) =>
  // BOUNDARY: The window handles failed navigation through did-fail-load.
  Effect.ignore(Effect.tryPromise(() => contents.loadURL(address)));

/** Loads the page of a window again, also one that has died, or that an explanation is there for. */
export const reload = (contents: WebContents, isAnew = false) =>
  Effect.suspend(() => {
    const explained = explainedBy(contents.getURL());
    if (explained !== undefined && !contents.navigationHistory.canGoBack()) {
      return load(contents, explained);
    }
    if (explained !== undefined) {
      contents.navigationHistory.goBack();
    } else if (isAnew) {
      contents.reloadIgnoringCache();
    } else {
      contents.reload();
    }
    return Effect.void;
  });
