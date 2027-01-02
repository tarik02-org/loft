import { appMenusOf } from "@loft/client/menu/appMenu";
import type { AppMenuEntry, ShellServer } from "@loft/domain/Shell";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";

import type { Server } from "./address.ts";
import { ElectronApp } from "./electron/ElectronApp.ts";
import { ElectronMenu } from "./electron/ElectronMenu.ts";
import type { OpenApp, OpenApps } from "./openApps.ts";

/** What the Dock offers while no page says more. */
const DOCK: ReadonlyArray<AppMenuEntry> = [{ _tag: "Own", own: "newWindow" }];

interface AppMenusOptions {
  /** Whether a window is there with these contents, and no app in it. */
  readonly isOfShell: (contents: number) => Effect.Effect<boolean>;
  /** The saved ones, as the page of `current` sees them. */
  readonly serversFor: (current: Server | undefined) => Effect.Effect<ReadonlyArray<ShellServer>>;
}

/** Keeps the menu of the system as the page in front says it is. */
export const makeAppMenus = Effect.fnUntraced(function* (
  apps: OpenApps,
  { isOfShell, serversFor }: AppMenusOptions,
) {
  const { isMac } = yield* ElectronApp;
  const menu = yield* ElectronMenu;
  const last = yield* Ref.make<number | undefined>(undefined);

  /** The app in front. Where its window has gone, the one opened last, which may only be put away. */
  const inFront = Effect.gen(function* () {
    const contents = yield* Ref.get(last);
    const open = (yield* apps.all).filter(({ isOfApp }) => isOfApp);
    const front = open.find(({ window }) => window.contents === contents);
    return front ?? (contents !== undefined && (yield* isOfShell(contents)) ? undefined : open.at(-1));
  });

  const show = Effect.gen(function* () {
    const front: OpenApp | undefined = yield* inFront;
    yield* menu.show({
      menus: front?.menu?.menus ?? appMenusOf(isMac ? "mac" : "system"),
      servers: yield* serversFor(front?.server),
      dock: front?.menu?.dock ?? DOCK,
    });
  });

  return {
    inFront,
    /** The contents in front, also those of the shell's own pages. */
    contents: Ref.get(last),
    show,
    come: (contents: number | undefined) => Effect.andThen(Ref.set(last, contents), show),
  };
});
