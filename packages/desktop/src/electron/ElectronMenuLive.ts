import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Menu } from "electron";

import { ElectronMenu } from "./ElectronMenu.ts";
import { makeMenu } from "./menu.ts";
import { reload } from "./reload.ts";
import { makeRunning } from "./running.ts";

export const ElectronMenuLive = Layer.succeed(
  ElectronMenu,
  ElectronMenu.of({
    show: Effect.fnUntraced(function* ({ newWindow, otherServer, licenses }) {
      const run = yield* makeRunning;
      yield* Effect.sync(() => {
        Menu.setApplicationMenu(
          makeMenu({
            newWindow: () => {
              run(newWindow);
            },
            openPage: (contents) => {
              run(otherServer(contents));
            },
            openLicenses: () => {
              run(licenses);
            },
            reload: (contents, isAnew) => {
              run(reload(contents, isAnew));
            },
          }),
        );
      });
    }),
  }),
);
