import * as Effect from "effect/Effect";

import type { Server } from "./address.ts";
import { ADDRESS_ARGUMENT, LOCAL_ARGUMENT, SERVER_ARGUMENT } from "./channels.ts";
import { ElectronApp } from "./electron/ElectronApp.ts";
import { ElectronShell } from "./electron/ElectronShell.ts";
import { ElectronWindow, WindowEvent } from "./electron/ElectronWindow.ts";
import type { OpenWindow } from "./electron/ElectronWindow.ts";
import { boundsFor } from "./Kept.ts";
import type { Place } from "./Kept.ts";
import { KeptStore } from "./KeptStore.ts";
import { questionBefore } from "./leaving.ts";
import { destinationOf, isApp } from "./navigation.ts";
import type { Destination } from "./navigation.ts";
import { Notices } from "./Notices.ts";
import { MenuNews } from "./contract.ts";
import type { OpenApp, OpenApps } from "./openApps.ts";
import { OwnPage } from "./OwnPage.ts";
import { partitionOf } from "./partition.ts";
import { connectionProblem, pageProblem } from "./ServerProblem.ts";
import type { ServerProblem } from "./ServerProblem.ts";
import { Servers } from "./Servers.ts";

interface Opening {
  /** The place in the app; its beginning without one. */
  readonly address?: string;
  /** The window that it takes the place of (reused in-place when its frame matches). */
  readonly instead?: OpenWindow;
}

type Whose = Pick<OpenApp, "server" | "origin">;
/** A link may have the address by which people know the server. The session has it go over TLS where that is so. */
const whereTo = (address: string, { server, origin }: Whose): Destination =>
  destinationOf(address, server) === "app" ? "app" : destinationOf(address, origin);

/** Opens a window with an app: where it is on the screen, what becomes of a page that does not come, and its end. */
export const makeAppWindow = Effect.fnUntraced(function* (apps: OpenApps) {
  const electron = yield* ElectronApp;
  const system = yield* ElectronShell;
  const windows = yield* ElectronWindow;
  const kept = yield* KeptStore;
  const notices = yield* Notices;
  const page = yield* OwnPage;
  const servers = yield* Servers;

  const remember = (place: Place) => kept.change((before) => ({ ...before, place }));
  // Closed one by one, they tell their places. If the system ends the shell, as when somebody logs out, they do not.
  yield* Effect.addFinalizer(() =>
    Effect.flatMap(apps.all, (open) =>
      Effect.forEach(open, ({ window }) => Effect.flatMap(window.place, remember), { discard: true }),
    ),
  );

  /** Tells on the shell's own page what is wrong, in place of the window. */
  const fail = Effect.fnUntraced(function* (window: OpenWindow, server: Server, problem: ServerProblem, at: string) {
    const url = URL.parse(at);
    const next =
      url === null || !isApp(at) ? undefined : { host: new URL(server).host, path: `${url.pathname}${url.search}` };
    yield* page.open({ failed: { server, problem: yield* servers.problemOf(server, problem) }, next, reuse: window });
    yield* window.close;
  });

  const forget = Effect.fnUntraced(function* (contents: number) {
    yield* apps.remove(contents);
    // A window with a picture hears nothing for the app.
    if (!(yield* apps.all).some(({ isOfApp }) => isOfApp)) {
      yield* electron.showUnread(0);
      yield* notices.end;
    }
  });

  const open = Effect.fn("Apps.open")(function* (
    server: Server,
    { address: asked = server, instead }: Opening = {},
  ): Effect.fn.Return<void> {
    const origin = yield* servers.prepare(server);
    const address = destinationOf(asked, server) === "app" ? `${origin}${asked.slice(server.length)}` : asked;
    const { place, frameless, local } = yield* kept.now;
    const { width, height, ...corner } = boundsFor(place, yield* windows.screens);
    const isFirst = (yield* apps.all).length === 0;
    const isOfApp = isApp(address);
    const isFrameless = isOfApp && frameless.includes(server);
    const before = instead === undefined ? undefined : yield* instead.place;
    const { isMaximized = isFirst && place?.isMaximized === true, ...bounds } = before ?? {};
    /** Which one it is, once it is there. */
    let contents: number | undefined;
    let openWindow: OpenWindow | undefined;
    const window = yield* windows.open({
      reuse: instead,
      partition: partitionOf(server),
      // Another window right over the first would look as if that were gone.
      ...(isFirst ? corner : {}),
      width,
      height,
      ...bounds,
      minWidth: 360,
      minHeight: 320,
      isFrameless,
      preload: "appPreload",
      args: [
        `${SERVER_ARGUMENT}${origin}`,
        `${ADDRESS_ARGUMENT}${server}`,
        ...(server === local ? [LOCAL_ARGUMENT] : []),
      ],
      mayGo: (to) => whereTo(to, { server, origin }) === "app",
      beforeLeaving: (at) => questionBefore(at, origin),
      isOnlyHidden: () => contents !== undefined && notices.areWanted() && apps.isOnlyOfApp(contents),
      otherServer: Effect.suspend(() => page.open({ reuse: openWindow })),
      drawsMenus: () => contents !== undefined && apps.isDrawing(contents),
      hear: (event, own) =>
        WindowEvent.$match(event, {
          MenuWanted: ({ menu }) => own.tell(MenuNews, menu),
          Asked: ({ address: to }) => go({ server, origin }, to),
          HeldBack: ({ address: to }) => go({ server, origin }, to),
          Began: () => apps.begin(own.contents),
          Arrived: ({ address: at, status }) => {
            // A picture or a file has a window too, and that it is gone says nothing of the server.
            const problem = isApp(at) ? pageProblem(status) : undefined;
            return Effect.andThen(
              apps.arrive(own.contents, isApp(at)),
              problem === undefined ? Effect.void : fail(own, server, problem, at),
            );
          },
          Failed: ({ address: at, said }) => fail(own, server, connectionProblem(said), at),
          Died: () => Effect.void,
          Closing: ({ place: last }) => remember(last),
          Closed: () => forget(own.contents),
        }),
    });
    contents = window.contents;
    openWindow = window;
    yield* apps.add({ window, server, origin, isFrameless, isOfApp });
    if (isMaximized && instead === undefined) {
      yield* window.maximize;
    }
    if (instead !== undefined) {
      yield* instead.close;
    }
    yield* window.load(address);
  });

  const go = (at: Whose, address: string): Effect.Effect<void> => {
    switch (whereTo(address, at)) {
      case "app":
        return open(at.server, { address });
      case "browser":
        return system.openOutside(address);
      case "nowhere":
        return Effect.void;
    }
  };

  return open;
});
