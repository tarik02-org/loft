import type { AppMenu } from "@loft/domain/Shell";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import { app, Menu } from "electron";

import type { Platform } from "./accelerator.ts";
import { act } from "./acting.ts";
import { ElectronMenu } from "./ElectronMenu.ts";
import type { MenuChosen, SystemMenus } from "./ElectronMenu.ts";
import { entriesOf, itemId, templateOf } from "./menuTemplate.ts";
import { during, makeRunning } from "./running.ts";

const PLATFORM: Platform = process.platform === "darwin" ? "mac" : process.platform === "win32" ? "windows" : "linux";

/** What of an item can change while it is there: an open menu would close for another one. */
const withoutStanding = (menus: ReadonlyArray<AppMenu>) =>
  menus.map(({ name, parts }) => ({
    name,
    parts: parts.map((part) =>
      part._tag === "Command" ? { ...part, isEnabled: true, isChecked: part.isChecked !== null } : part,
    ),
  }));

/** Has the items that are there stand as these do. */
function stand(menus: ReadonlyArray<AppMenu>) {
  const menu = Menu.getApplicationMenu();
  for (const part of menus.flatMap(({ parts }) => parts)) {
    const item = part._tag === "Command" ? menu?.getMenuItemById(itemId(part.id)) : undefined;
    if (part._tag === "Command" && item !== undefined && item !== null) {
      item.enabled = part.isEnabled;
      item.checked = part.isChecked === true;
    }
  }
}

export const makeElectronMenu = Effect.fn("makeElectronMenu")(function* () {
  const run = yield* makeRunning();
  let hears: ((chosen: MenuChosen) => Effect.Effect<void>) | undefined;
  let shown: SystemMenus | undefined;

  const options = {
    platform: PLATFORM,
    act: (...asked: Parameters<typeof act>) => {
      run(act(...asked));
    },
    choose: (chosen: MenuChosen) => {
      run(hears?.(chosen) ?? Effect.void);
    },
  };

  const hear: ElectronMenu["Service"]["hear"] = Effect.fn("ElectronMenu.hear")((handle) =>
    during(
      () => {
        hears = handle;
      },
      () => {
        hears = undefined;
      },
    ),
  );

  const show = Effect.fnUntraced(function* (next: SystemMenus) {
    return yield* Effect.sync(() => {
      const before = shown;
      shown = next;
      const isSame = Equal.equals(before?.menus, next.menus) && Equal.equals(before?.servers, next.servers);
      // Linux reads a global menu only once, and looks at no item again.
      const canStand =
        PLATFORM === "mac" &&
        before !== undefined &&
        Equal.equals(withoutStanding(before.menus), withoutStanding(next.menus)) &&
        Equal.equals(before.servers, next.servers);
      if (!isSame && canStand) {
        stand(next.menus);
      } else if (!isSame) {
        Menu.setApplicationMenu(Menu.buildFromTemplate(templateOf(next, options)));
      }
      if (!Equal.equals(before?.dock, next.dock)) {
        app.dock?.setMenu(Menu.buildFromTemplate(entriesOf(next.dock, options)));
      }
    });
  });

  return ElectronMenu.of({ hear, show });
});

export const ElectronMenuLive = Layer.effect(ElectronMenu, makeElectronMenu());
