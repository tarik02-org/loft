import type { ShellAppMenu } from "@loft/domain/Shell";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";

import type { Server } from "./address.ts";
import type { OpenWindow } from "./electron/ElectronWindow.ts";
import { isOf } from "./hearing.ts";
import type { Sender } from "./hearing.ts";

export interface OpenApp {
  readonly window: OpenWindow;
  readonly server: Server;
  /** Of its pages, which come over TLS from a server that is known by its key. */
  readonly origin: string;
  /** Whether it has the app now, and not a picture, a file or the documentation of its server. */
  readonly isOfApp: boolean;
  /** Whether its page goes to a place by itself, without being loaded again. */
  readonly isFollowing: boolean;
  /** Whether its page wants to know of this computer. */
  readonly isHeeding: boolean;
  /** Whether its page wants to know of saved servers and local server status. */
  readonly isHeedingDesktop: boolean;
  /** Whether its page draws the menus of its fields. */
  readonly hasMenus: boolean;
  /** Whether its page has the menu of the app too. */
  readonly hasAppMenu: boolean;
  /** What the system shows of it while its window is in front; nothing for the default menu. */
  readonly menu: ShellAppMenu | null;
}

/** Of a page that has only just begun. */
const NOTHING_ASKED = {
  isFollowing: false,
  isHeeding: false,
  isHeedingDesktop: false,
  hasMenus: false,
  hasAppMenu: false,
  menu: null,
} as const;

/** Which apps are open, and what the page in each has asked for. Nobody else knows a window by its number. */
export const makeOpenApps = Effect.fnUntraced(function* () {
  /** By the numbers of their contents, in the order in which they were opened. */
  const apps = yield* Ref.make<ReadonlyMap<number, OpenApp>>(new Map());
  const change = (
    contents: number,
    asked: Partial<
      Pick<
        OpenApp,
        "isOfApp" | "isFollowing" | "isHeeding" | "isHeedingDesktop" | "hasMenus" | "hasAppMenu" | "menu"
      >
    >,
  ) =>
    Ref.update(apps, (open) => {
      const app = open.get(contents);
      return app === undefined ? open : new Map([...open, [contents, { ...app, ...asked }]]);
    });
  return {
    all: Effect.map(Ref.get(apps), (open) => [...open.values()]),
    add: (app: Pick<OpenApp, "window" | "server" | "origin" | "isOfApp">) =>
      Ref.update(apps, (open) => new Map(open).set(app.window.contents, { ...app, ...NOTHING_ASKED })),
    remove: (contents: number) =>
      Ref.update(apps, (open) => new Map([...open].filter(([other]) => other !== contents))),
    arrive: (contents: number, isOfApp: boolean) => change(contents, { isOfApp }),
    /** Whether this window alone has the app. For Electron, which waits for the answer. */
    isOnlyOfApp: (contents: number) => {
      const ofApp = [...Ref.getUnsafe(apps)].filter(([, { isOfApp }]) => isOfApp);
      return ofApp.length === 1 && ofApp[0]?.[0] === contents;
    },
    /** The app that a message came from; nothing if it is from another page, or from one inside of it. */
    from: (sender: Sender) =>
      Effect.map(Ref.get(apps), (open) => {
        const app = open.get(sender.contents);
        return app !== undefined && isOf(sender, app.origin) ? app : undefined;
      }),
    follow: (contents: number, isFollowing: boolean) => change(contents, { isFollowing }),
    heed: (contents: number, isHeeding: boolean) => change(contents, { isHeeding }),
    heedDesktop: (contents: number, isHeedingDesktop: boolean) => change(contents, { isHeedingDesktop }),
    drawMenus: (contents: number, hasMenus: boolean) => change(contents, { hasMenus }),
    heedAppMenu: (contents: number, hasAppMenu: boolean) => change(contents, { hasAppMenu }),
    showMenu: (contents: number, menu: ShellAppMenu | null) => change(contents, { menu }),
    /** Whether the page in a window has the menu of the app. For Electron, which waits for the answer. */
    hasAppMenu: (contents: number) => Ref.getUnsafe(apps).get(contents)?.hasAppMenu === true,
    /** Whether the page in a window does. For Electron, which waits for the answer. */
    isDrawing: (contents: number) => Ref.getUnsafe(apps).get(contents)?.hasMenus === true,
    /** The page that begins has to ask again. */
    begin: (contents: number) => change(contents, NOTHING_ASKED),
  };
});
export type OpenApps = Effect.Success<ReturnType<typeof makeOpenApps>>;
