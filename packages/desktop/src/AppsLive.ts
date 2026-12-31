import type { Chosen } from "@loft/domain/Theme";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";

import type { Server } from "./address.ts";
import { Apps } from "./Apps.ts";
import { makeAppWindow } from "./appWindow.ts";
import { ComputerNews, Go, Refused } from "./contract.ts";
import { ElectronApp } from "./electron/ElectronApp.ts";
import { ElectronShell } from "./electron/ElectronShell.ts";
import type { OpenWindow } from "./electron/ElectronWindow.ts";
import { withFrameless, withServer } from "./Kept.ts";
import { KeptStore } from "./KeptStore.ts";
import { LicensesPage } from "./LicensesPage.ts";
import { LINK_SCHEME, readLink, serverOf } from "./link.ts";
import type { Link } from "./link.ts";
import { LocalServer } from "./LocalServer.ts";
import { isApp, isSignInPage } from "./navigation.ts";
import { Notices } from "./Notices.ts";
import type { Heeding } from "./Notices.ts";
import { makeOpenApps } from "./openApps.ts";
import type { OpenApp } from "./openApps.ts";
import { OwnPage } from "./OwnPage.ts";
import { ThisComputer } from "./ThisComputer.ts";

export const makeApps = Effect.fn("makeApps")(function* () {
  const electron = yield* ElectronApp;
  const system = yield* ElectronShell;
  const kept = yield* KeptStore;
  const notices = yield* Notices;
  const page = yield* OwnPage;
  const computer = yield* ThisComputer;
  const licenses = yield* LicensesPage;
  const local = yield* LocalServer;
  const scope = yield* Effect.scope;
  const apps = yield* makeOpenApps();
  const open = yield* makeAppWindow(apps);

  const tellOf = ({ window, server }: OpenApp) =>
    Effect.flatMap(computer.toldTo(server), (told) => window.tell(ComputerNews, told ?? null));

  const showMode = (mode: Chosen["mode"]) =>
    Effect.andThen(
      electron.showMode(mode),
      kept.change((before) => ({ ...before, mode })),
    );

  const choose = Effect.fn("Apps.choose")(function* (server: Server) {
    const { servers: known } = yield* kept.now;
    if (known[0] !== server) {
      // What the app of the one before has told: this one tells its own once somebody is signed in.
      yield* electron.showUnread(0);
      yield* showMode("system");
    }
    yield* kept.change((before) => withServer(before, server));
  });

  const closeAll = Effect.fnUntraced(function* (isWanted: (app: OpenApp) => boolean) {
    yield* Effect.forEach((yield* apps.all).filter(isWanted), ({ window }) => window.close, { discard: true });
  });

  const change = Effect.fn("Apps.change")(function* (server: Server, path = "/") {
    yield* choose(server);
    yield* open(server, { address: `${server}${path}` });
    yield* page.close;
    yield* closeAll((app) => app.server !== server);
  });

  /**
   * Opens the server on this computer. If it runs, that takes a moment, and what is newer comes meanwhile. Else the
   * shell's own page has it started, and shows how that goes.
   */
  const openLocal = Effect.fnUntraced(function* (server: Server, next?: Link) {
    if (!(yield* local.isRunning)) {
      yield* page.open({ isBringing: true, next });
      return;
    }
    yield* local
      .bring(() => Effect.void)
      .pipe(
        Effect.flatMap((at) => change(at, next?.path)),
        Effect.andThen(Effect.forkIn(local.update, scope)),
        Effect.catchTag("ServerProblem", ({ reason, detail }) =>
          page.open({ failed: { server, problem: { reason, detail } }, next }),
        ),
      );
  });

  const openLast = Effect.gen(function* () {
    const all = yield* apps.all;
    const last = all.findLast(({ isOfApp }) => isOfApp) ?? all.at(-1);
    const window = last?.window ?? Option.getOrUndefined(yield* page.window);
    if (window !== undefined) {
      yield* window.bringUp;
      return;
    }
    const { servers: known, local: own } = yield* kept.now;
    const [server] = known;
    yield* server === undefined ? page.open() : server === own ? openLocal(server) : open(server);
  });
  const openLink = Effect.fn("Apps.openLink")(function* (link: Link) {
    const { servers: known } = yield* kept.now;
    const server = serverOf(link, known);
    if (server === undefined) {
      // Nobody has begun to sign in from here at a server that this shell does not know.
      yield* link.isSignIn === true ? openLast : page.open({ offered: link.host, next: link });
      return;
    }
    for (const { window, origin, isFollowing, goesOn } of (yield* apps.all)
      .filter((app) => app.server === server)
      .toReversed()) {
      if (isApp(yield* window.address)) {
        yield* window.bringUp;
        yield* isFollowing && (link.isSignIn !== true || goesOn)
          ? window.tell(Go, link.path)
          : window.load(`${origin}${link.path}`);
        return;
      }
    }
    yield* server === (yield* kept.now).local ? openLocal(server, link) : change(server, link.path);
  });
  /** What becomes of the notifications of an app. */
  const heedingOf = ({ window, server }: OpenApp): Heeding => ({
    // The page has written it, so it leads only where a link may.
    onPressed: (path) => {
      const link = readLink(`${LINK_SCHEME}://${new URL(server).host}${path}`);
      return link === undefined ? openLast : openLink(link);
    },
    onRefused: (why) => window.tell(Refused, why),
    onOpen: openLast,
  });

  const signInHere = ({ window, server, origin }: OpenApp) =>
    local
      .bring(() => Effect.void)
      .pipe(
        Effect.andThen(window.load(`${origin}/`)),
        Effect.catchTag("ServerProblem", ({ reason, detail }) =>
          page.open({ failed: { server, problem: { reason, detail } } }),
        ),
      );

  const endNotices = Effect.fnUntraced(function* (window: OpenWindow) {
    const wereWanted = notices.areWanted();
    yield* notices.end;
    // Its sign is gone, and nothing would show any more that it still runs.
    if (wereWanted && (yield* window.isPutAway)) {
      yield* window.bringUp;
    }
  });

  return Apps.of({
    choose,
    change,
    close: (server) => closeAll((app) => app.server === server),
    openLink,
    openLast,
    hear: Effect.fn("Apps.hear")(function* (message, sender) {
      const from = yield* apps.from(sender);
      if (from === undefined) {
        return;
      }
      const known = yield* kept.now;
      yield* Match.valueTags(message, {
        Unread: ({ count }) => electron.showUnread(count),
        Mode: ({ mode }) => showMode(mode),
        OtherServer: () => page.open(),
        Licenses: () => licenses.open,
        // In the browser of the person, who may be signed in there already, and has their passwords.
        SignInAt: ({ address, goesOn = false }) =>
          isSignInPage(address)
            ? Effect.andThen(apps.goOn(sender.contents, goesOn), system.openOutside(address))
            : Effect.void,
        Told: ({ all: told }) =>
          told === null ? endNotices(from.window) : notices.tell(from.server, told, heedingOf(from)),
        Notify: ({ one }) => notices.show(one, heedingOf(from)),
        // For the server that the window is of, whatever the page says of itself.
        ThisComputer: ({ word }) => computer.open(from.server, word),
        Chosen: ({ chosen }) => from.window.answerMenu(chosen),
        SignInHere: () => (known.local === from.server ? signInHere(from) : Effect.void),
      });
    }),
    hearClearance: Effect.fn("Apps.hearClearance")(function* (keepsClear, sender) {
      const from = yield* apps.from(sender);
      if (from === undefined || !isApp(sender.address)) {
        return;
      }
      const { window, server, isFrameless } = from;
      if ((yield* kept.now).frameless.includes(server) !== keepsClear) {
        yield* kept.change((before) => withFrameless(before, server, keepsClear));
      }
      if (isFrameless && !keepsClear) {
        yield* open(server, { address: sender.address, instead: window });
      }
    }),
    hearFollowing: Effect.fn("Apps.hearFollowing")(function* (follows, sender) {
      if ((yield* apps.from(sender)) !== undefined) {
        yield* apps.follow(sender.contents, follows);
      }
    }),
    hearHeeding: Effect.fn("Apps.hearHeeding")(function* (heeds, sender) {
      const from = yield* apps.from(sender);
      if (from !== undefined) {
        yield* apps.heed(sender.contents, heeds);
        yield* heeds ? tellOf(from) : Effect.void;
      }
    }),
    hearMenus: Effect.fn("Apps.hearMenus")(function* (hasMenus, sender) {
      if ((yield* apps.from(sender)) !== undefined) {
        yield* apps.drawMenus(sender.contents, hasMenus);
      }
    }),
    give: Effect.fn("Apps.give")(function* (path, sender) {
      const from = yield* apps.from(sender);
      return from === undefined ? Option.none() : Option.some(yield* computer.give(from.server, path));
    }),
    takeBack: Effect.fn("Apps.takeBack")(function* (path, mayEnd, sender) {
      const from = yield* apps.from(sender);
      return from === undefined ? Option.none() : Option.some(yield* computer.takeBack(from.server, path, mayEnd));
    }),
    tellComputer: Effect.flatMap(apps.all, (known) =>
      Effect.forEach(
        known.filter(({ isHeeding }) => isHeeding),
        tellOf,
        { discard: true },
      ),
    ),
  });
});

export const AppsLive = Layer.effect(Apps, makeApps());
