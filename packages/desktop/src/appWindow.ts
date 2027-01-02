import * as Effect from "effect/Effect";

import type { Server } from "./address.ts";
import { ADDRESS_ARGUMENT, LOCAL_ARGUMENT, SERVER_ARGUMENT } from "./channels.ts";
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
import { AppMenuNews, MenuNews } from "./contract.ts";
import type { OpenApp, OpenApps } from "./openApps.ts";
import { OwnPage } from "./OwnPage.ts";
import { partitionOf } from "./partition.ts";
import { connectionProblem, pageProblem } from "./ServerProblem.ts";
import type { ServerProblem } from "./ServerProblem.ts";
import { Servers } from "./Servers.ts";

type Whose = Pick<OpenApp, "server" | "origin">;
/** A link may have the address by which people know the server. The session has it go over TLS where that is so. */
const whereTo = (address: string, { server, origin }: Whose): Destination =>
  destinationOf(address, server) === "app" ? "app" : destinationOf(address, origin);

/** Opens a window with an app: where it is on the screen, what becomes of a page that does not come, and its end. */
export const makeAppWindow = Effect.fnUntraced(function* (apps: OpenApps, showMenu: Effect.Effect<void>) {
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
      Effect.forEach(
        open.filter(({ isOfApp }) => isOfApp),
        ({ window }) => Effect.flatMap(window.place, remember),
        { discard: true },
      ),
    ),
  );

  /** Tells on the shell's own page what is wrong, in place of the window. */
  const fail = Effect.fnUntraced(function* (window: OpenWindow, server: Server, problem: ServerProblem, at: string) {
    const url = URL.parse(at);
    const next =
      url === null || !isApp(at) ? undefined : { host: new URL(server).host, path: `${url.pathname}${url.search}` };
    const told = yield* servers.problemOf(server, problem);
    // The key of the one on this computer is in the person's own files, so nobody has to say that a new one is well.
    const isNewHere = told.reason === "anotherKey" && server === (yield* kept.now).local;
    yield* page.open({
      ...(isNewHere ? { isBringing: true } : { failed: { server, problem: told } }),
      next,
      reuse: window,
    });
    yield* window.close;
  });

  const forget = Effect.fnUntraced(function* (contents: number, server: Server) {
    yield* apps.remove(contents);
    yield* showMenu;
    // A window with a picture hears nothing for the app.
    const remaining = yield* apps.all;
    if (!remaining.some((app) => app.isOfApp && app.server === server)) {
      yield* notices.end(server);
      yield* notices.unread(server, 0);
    }
  });

  const open = Effect.fn("Apps.open")(function* (
    server: Server,
    asked: string = server,
    reuse?: OpenWindow,
  ): Effect.fn.Return<void> {
    const origin = yield* servers.prepare(server);
    const address = destinationOf(asked, server) === "app" ? `${origin}${asked.slice(server.length)}` : asked;
    const { place, local } = yield* kept.now;
    const { width, height, ...corner } = boundsFor(place, yield* windows.screens);
    const isOfApp = isApp(address);
    const isFirst = isOfApp && !(yield* apps.all).some((app) => app.isOfApp);
    /** Which one it is, once it is there. */
    let contents: number | undefined;
    let openWindow: OpenWindow | undefined;
    const window = yield* windows.open({
      reuse,
      partition: partitionOf(server),
      // Another window right over the first would look as if that were gone.
      ...(isFirst ? corner : {}),
      width,
      height,
      minWidth: 360,
      minHeight: 320,
      isFrameless: isOfApp,
      preload: "appPreload",
      args: [
        `${SERVER_ARGUMENT}${origin}`,
        `${ADDRESS_ARGUMENT}${server}`,
        ...(server === local ? [LOCAL_ARGUMENT] : []),
      ],
      mayGo: (to) => whereTo(to, { server, origin }) === "app",
      beforeLeaving: (at) => questionBefore(at, origin),
      isOnlyHidden: () => contents !== undefined && notices.areWanted(server) && apps.isOnlyOfApp(contents),
      otherServer: Effect.suspend(() => page.open({ reuse: openWindow })),
      drawsMenus: () => contents !== undefined && apps.isDrawing(contents),
      drawsAppMenu: () => contents !== undefined && apps.hasAppMenu(contents),
      hear: (event, own) =>
        WindowEvent.$match(event, {
          MenuWanted: ({ menu }) => own.tell(MenuNews, menu),
          AppMenuWanted: () => own.tell(AppMenuNews, { _tag: "Asked" }),
          Asked: ({ address: to }) => go({ server, origin }, to),
          HeldBack: ({ address: to }) => go({ server, origin }, to),
          Began: () => Effect.andThen(apps.begin(own.contents), showMenu),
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
          Closing: ({ place: last }) => (isOfApp ? remember(last) : Effect.void),
          Closed: () => forget(own.contents, server),
        }),
    });
    contents = window.contents;
    openWindow = window;
    yield* apps.add({ window, server, origin, isOfApp });
    if (isFirst && place?.isMaximized === true) {
      yield* window.maximize;
    }
    yield* window.load(address);
  });

  const go = (at: Whose, address: string): Effect.Effect<void> => {
    switch (whereTo(address, at)) {
      case "app":
        return open(at.server, address);
      case "browser":
        return system.openOutside(address);
      case "nowhere":
        return Effect.void;
    }
  };

  return open;
});
