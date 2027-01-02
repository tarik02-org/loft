import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { Menu, nativeImage, Tray } from "electron";

import { ElectronTray } from "./ElectronTray.ts";
import type { TrayOptions } from "./ElectronTray.ts";
import { makeRunning } from "./running.ts";

/** As large as Windows and most of Linux draw it; both make it smaller where they need that. */
const SIZE = 32;

export const makeElectronTray = Effect.fn("makeElectronTray")(function* () {
  const path = yield* Path.Path;
  const run = yield* makeRunning();
  let tray: Tray | undefined;
  const hide = Effect.sync(() => {
    tray?.destroy();
    tray = undefined;
  });
  yield* Effect.addFinalizer(() => hide);

  const menuOf = ({ onOpen, onQuit }: TrayOptions) =>
    Menu.buildFromTemplate([
      {
        label: "Open Loft",
        click: () => {
          run(onOpen);
        },
      },
      { type: "separator" },
      {
        label: "Quit",
        click: () => {
          run(onQuit);
        },
      },
    ]);

  const show = Effect.fnUntraced(function* ({ onOpen, onQuit }: TrayOptions) {
    return yield* Effect.sync(() => {
      if (tray !== undefined) {
        return;
      }
      const image = nativeImage.createFromPath(path.join(import.meta.dirname, "icon-512.png"));
      tray = new Tray(image.resize({ width: SIZE, height: SIZE }));
      tray.setToolTip("Loft");
      // Some of Linux has only the menu.
      tray.on("click", () => {
        run(onOpen);
      });
      tray.setContextMenu(menuOf({ onOpen, onQuit }));
    });
  });

  return ElectronTray.of({ show, hide });
});

export const ElectronTrayLive = Layer.effect(ElectronTray, makeElectronTray());
