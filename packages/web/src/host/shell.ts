import * as Effect from "effect/Effect";
import type { ShellBridge } from "@loft/domain/Shell";

import { browser } from "#/host/browser.ts";
import type { Host, HostComputer, HostDesktop, Notifier, TextMenus } from "#/host/Host.ts";

/** Kept with the cookie of the server, so it is of this app and this server. */
const NOTIFIES = "loft.notifies";

const notifierOf = ({ tell, heedRefusals }: ShellBridge): Notifier | undefined =>
  heedRefusals === undefined
    ? undefined
    : {
        isOn: () => localStorage.getItem(NOTIFIES) !== null,
        turn: (isOn) => {
          if (isOn) {
            localStorage.setItem(NOTIFIES, "yes");
          } else {
            localStorage.removeItem(NOTIFIES);
          }
        },
        tell: (all) => {
          tell({ _tag: "Told", all });
        },
        show: (one) => {
          tell({ _tag: "Notify", one });
        },
        onRefused: (heed) => heedRefusals(heed),
      };

const computerOf = ({ tell, heedComputer, pathOf, give, takeBack }: ShellBridge): HostComputer | undefined =>
  heedComputer === undefined
    ? undefined
    : {
        heed: (heed) => heedComputer(heed),
        // It is empty for what was never a file, such as a picture that was copied.
        pathOf: (file) => pathOf?.(file) || undefined,
        give,
        takeBack,
        choose: (word) => {
          tell({ _tag: "ThisComputer", word });
        },
      };

const textMenusOf = ({ tell, heedMenus }: ShellBridge): TextMenus | undefined =>
  heedMenus === undefined
    ? undefined
    : {
        heed: (heed) => heedMenus(heed),
        choose: (chosen) => {
          tell({ _tag: "Chosen", chosen });
        },
      };

const desktopOf = ({ tell, heedDesktop }: ShellBridge): HostDesktop | undefined =>
  heedDesktop === undefined
    ? undefined
    : {
        heed: (heed) => heedDesktop(heed),
        switchServer: (server) => {
          tell({ _tag: "SwitchServer", server });
        },
        localAction: (action) => {
          tell({ _tag: "LocalAction", action });
        },
        setAskOnLaunch: (ask) => {
          tell({ _tag: "SetAskOnLaunch", ask });
        },
      };

/** The desktop shell, `packages/desktop`: a window that has nothing but the app in it. */
export const makeShell = (bridge: ShellBridge): Host => ({
  // Its menu has only what the app leaves alone, but this is the system's.
  keptKeys: (platform) => (platform === "mac" ? ["Mod+Q"] : []),
  // Only Windows asks for one itself. Elsewhere that is the work of a browser, and the shell would wait for nothing.
  hasPasskeys: () => /\bWindows\b/.test(navigator.userAgent) && browser.hasPasskeys(),
  // These end the page where a style is asked for in there: https://crbug.com/583473835, which 47 has mended.
  canSkipHidden: !/\bElectron\/4[56]\./.test(navigator.userAgent),
  // It has a page of its own for that, which also tells of a certificate that is not valid. A worker would hide it.
  needsWorker: false,
  // Electron has no built-in two-finger overscroll swiper; default on for older shells, respect macOS setting when given.
  swipesHistory: bridge.swipesHistory ?? true,
  notifier: notifierOf(bridge),
  computer: computerOf(bridge),
  desktop: desktopOf(bridge),
  textMenus: textMenusOf(bridge),
  showUnread: (count) => {
    browser.showUnread(count);
    bridge.tell({ _tag: "Unread", count });
  },
  showMode: (mode) => {
    bridge.tell({ _tag: "Mode", mode });
  },
  signInHere:
    bridge.signsInHere === true
      ? () => {
          bridge.tell({ _tag: "SignInHere" });
        }
      : undefined,
  askForServer: () => {
    bridge.tell({ _tag: "OtherServer" });
  },
  showLicenses:
    bridge.hasLicenses === true
      ? () => {
          bridge.tell({ _tag: "Licenses" });
        }
      : undefined,
  followLinks: (go) => bridge.follow?.(go) ?? browser.followLinks(go),
  signInAt: (address) =>
    Effect.sync(() => {
      bridge.tell({ _tag: "SignInAt", address, goesOn: true });
    }),
  signsInBeside: true,
  // In the shell's words. An older one asks nobody: its window would only not close.
  askBeforeLeaving: (isBusy) =>
    bridge.asksBeforeLeaving === true ? browser.askBeforeLeaving(isBusy) : () => undefined,
});
