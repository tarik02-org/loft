import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import type { HotkeyChord } from "@tanstack/react-hotkeys";
import * as Effect from "effect/Effect";

import { noteActing } from "@loft/client/waking/acting";
import type { Host } from "#/host/Host.ts";

/** What `worker/sw.ts` says of it. */
const isPressed = (said: unknown): said is { readonly open: string } =>
  typeof said === "object" && said !== null && "open" in said && typeof said.open === "string";

/** Those of a window with tabs. */
const KEPT: ReadonlyArray<HotkeyChord> = [
  "Mod+N",
  "Mod+T",
  "Mod+W",
  "Mod+Shift+N",
  "Mod+Shift+T",
  "Mod+Shift+W",
  "Control+Tab",
  "Control+Shift+Tab",
  "Control+PageUp",
  "Control+PageDown",
];
const MAC_KEPT: ReadonlyArray<HotkeyChord> = [
  "Mod+Q",
  "Mod+Shift+[BracketLeft]",
  "Mod+Shift+[BracketRight]",
  "Mod+Alt+ArrowLeft",
  "Mod+Alt+ArrowRight",
];

export const browser: Host = {
  keptKeys: (platform) => [...KEPT, ...(platform === "mac" ? MAC_KEPT : [])],
  // Browsers have passkeys for names only, so for `localhost` but not for `127.0.0.1`.
  hasPasskeys: () => browserSupportsWebAuthn() && !/^[\d.]+$|:/.test(window.location.hostname),
  canSkipHidden: true,
  needsWorker: true,
  // Browsers handle two-finger trackpad back/forward natively when horizontal overscroll is not blocked.
  swipesHistory: false,
  notifier: undefined,
  computer: undefined,
  desktop: undefined,
  textMenus: undefined,
  appMenu: undefined,
  showUnread: (count) => {
    document.title = count === 0 ? "Loft" : `(${count}) Loft`;
  },
  showMode: () => {
    // `wear.ts` tells it the color of the title bar, and tabs go by the browser's own settings.
  },
  signInHere: undefined,
  askForServer: undefined,
  showLicenses: undefined,
  // It opens a page for each. Only the worker has one that is open go somewhere: where a notification leads that
  // somebody pressed.
  followLinks: (go) => {
    if (!("serviceWorker" in navigator)) {
      return () => undefined;
    }
    const { serviceWorker } = navigator;
    const heed = (event: MessageEvent<unknown>) => {
      if (isPressed(event.data)) {
        noteActing();
        go(event.data.open);
      }
    };
    serviceWorker.addEventListener("message", heed);
    // Otherwise what came before the page was there is kept back.
    serviceWorker.startMessages();
    return () => {
      serviceWorker.removeEventListener("message", heed);
    };
  },
  signInAt: (address) =>
    Effect.callback<void>((resume) => {
      // The browser has kept the page, and shows it again to who goes back.
      window.addEventListener(
        "pageshow",
        () => {
          resume(Effect.void);
        },
        { once: true },
      );
      window.location.assign(address);
    }),
  signsInBeside: false,
  askBeforeLeaving: (isBusy) => {
    // In its own words: a page has no say in them.
    const ask = (event: BeforeUnloadEvent) => {
      if (isBusy()) {
        event.preventDefault();
      }
    };
    window.addEventListener("beforeunload", ask);
    return () => {
      window.removeEventListener("beforeunload", ask);
    };
  },
};
