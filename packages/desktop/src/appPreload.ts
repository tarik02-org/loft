import type {
  ShellBridge,
  ShellComputer,
  ShellDesktop,
  ShellMenu,
  ShellMenuNews,
  ShellWindow,
} from "@loft/domain/Shell";
import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { IpcRendererEvent } from "electron";

import {
  ADDRESS_ARGUMENT,
  APP_MENU,
  asks,
  COMPUTER,
  DESKTOP,
  FOLLOWS,
  GIVE,
  GO,
  HEEDS_APP_MENU,
  HEEDS_COMPUTER,
  HEEDS_DESKTOP,
  HEEDS_MENUS,
  LOCAL_ARGUMENT,
  MENU,
  NO_SWIPE_ARGUMENT,
  REFUSED,
  SERVER_ARGUMENT,
  TAKE_BACK,
  TELL,
} from "./channels.ts";

const NAME: keyof ShellWindow = "loftShell";
const argument = (name: string) => process.argv.find((one) => one.startsWith(name))?.slice(name.length);
const [server, address] = [argument(SERVER_ARGUMENT), argument(ADDRESS_ARGUMENT)];

// The shell looks at the sender of each message too: this only keeps other pages from knowing of it.
if (window.location.origin === server) {
  const bridge: ShellBridge = {
    ...(address === undefined ? {} : { address }),
    tell: (message) => {
      ipcRenderer.send(TELL, message);
    },
    follow: (go) => {
      const hear = (_event: IpcRendererEvent, path: string) => {
        go(path);
      };
      ipcRenderer.on(GO, hear);
      ipcRenderer.send(FOLLOWS, true);
      return () => {
        ipcRenderer.off(GO, hear);
        ipcRenderer.send(FOLLOWS, false);
      };
    },
    ...(process.argv.includes(LOCAL_ARGUMENT) ? { signsInHere: true } : {}),
    swipesHistory: !process.argv.includes(NO_SWIPE_ARGUMENT),
    heedRefusals: (heed) => {
      const hear = (_event: IpcRendererEvent, why: string) => {
        heed(why);
      };
      ipcRenderer.on(REFUSED, hear);
      return () => {
        ipcRenderer.off(REFUSED, hear);
      };
    },
    pathOf: (file) => webUtils.getPathForFile(file),
    give: (file) => ipcRenderer.invoke(asks(GIVE), webUtils.getPathForFile(file)),
    takeBack: (path, mayEnd) => ipcRenderer.invoke(asks(TAKE_BACK), { path, mayEnd }),
    heedComputer: (heed) => {
      const hear = (_event: IpcRendererEvent, now: ShellComputer | null) => {
        heed(now);
      };
      ipcRenderer.on(COMPUTER, hear);
      ipcRenderer.send(HEEDS_COMPUTER, true);
      return () => {
        ipcRenderer.off(COMPUTER, hear);
        ipcRenderer.send(HEEDS_COMPUTER, false);
      };
    },
    heedMenus: (heed) => {
      const hear = (_event: IpcRendererEvent, menu: ShellMenu) => {
        heed(menu);
      };
      ipcRenderer.on(MENU, hear);
      ipcRenderer.send(HEEDS_MENUS, true);
      return () => {
        ipcRenderer.off(MENU, hear);
        ipcRenderer.send(HEEDS_MENUS, false);
      };
    },
    heedAppMenu: (heed, draws) => {
      const hear = (_event: IpcRendererEvent, news: ShellMenuNews) => {
        heed(news);
      };
      ipcRenderer.on(APP_MENU, hear);
      if (draws) {
        ipcRenderer.send(HEEDS_APP_MENU, true);
      }
      return () => {
        ipcRenderer.off(APP_MENU, hear);
        if (draws) {
          ipcRenderer.send(HEEDS_APP_MENU, false);
        }
      };
    },
    heedDesktop: (heed) => {
      const hear = (_event: IpcRendererEvent, now: ShellDesktop) => {
        heed(now);
      };
      ipcRenderer.on(DESKTOP, hear);
      ipcRenderer.send(HEEDS_DESKTOP, true);
      return () => {
        ipcRenderer.off(DESKTOP, hear);
        ipcRenderer.send(HEEDS_DESKTOP, false);
      };
    },
  };
  contextBridge.exposeInMainWorld(NAME, bridge);
}
