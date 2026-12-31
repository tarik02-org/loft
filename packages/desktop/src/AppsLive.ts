import type { ShellDesktop } from "@loft/domain/Shell";
import type { Chosen } from "@loft/domain/Theme";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Server } from "./address.ts";
import { Apps } from "./Apps.ts";
import { makeAppWindow } from "./appWindow.ts";
import { ComputerNews, DesktopNews, Go, Refused } from "./contract.ts";
import { ElectronApp } from "./electron/ElectronApp.ts";
import { ElectronShell } from "./electron/ElectronShell.ts";
import type { OpenWindow } from "./electron/ElectronWindow.ts";
import { orderedServers, withAskOnLaunch, withFrameless, withServer } from "./Kept.ts";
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
import { Servers } from "./Servers.ts";
import { ThisComputer } from "./ThisComputer.ts";

const decodeServer = Schema.decodeUnknownOption(Server);

const REMOVE_LOCAL = {
  message: "Remove Loft from this computer?",
  detail:
    "Loft stops, and running agents with it. Your threads, settings and credentials stay on this computer, and are back if you use Loft here again.",
  leave: "Remove",
  stay: "Cancel",
} as const;

const hostNameOf = (server: Server, local: Server | null): string =>
  server === local ? "This computer" : new URL(server).host;

export const makeApps = Effect.fn("makeApps")(function* () {
  const electron = yield* ElectronApp;
  const system = yield* ElectronShell;
  const kept = yield* KeptStore;
  const notices = yield* Notices;
  const page = yield* OwnPage;
  const computer = yield* ThisComputer;
  const licenses = yield* LicensesPage;
  const local = yield* LocalServer;
  const servers = yield* Servers;
  const scope = yield* Effect.scope;
  const apps = yield* makeOpenApps();
  const open = yield* makeAppWindow(apps);

  const tellOf = ({ window, server }: OpenApp) =>
    Effect.flatMap(computer.toldTo(server), (told) => window.tell(ComputerNews, told ?? null));

  const desktopFor = Effect.fnUntraced(function* (current: Server): Effect.fn.Return<ShellDesktop> {
    const now = yield* kept.now;
    const isAvailable = yield* local.isThere;
    const status = isAvailable ? yield* local.status : null;
    const { pinned, all } = orderedServers(now);
    const pinnedSet = new Set(pinned);
    return {
      servers: all.map((origin) => ({
        origin,
        name: hostNameOf(origin, now.local),
        isLocal: origin === now.local,
        isCurrent: origin === current,
        isPinned: pinnedSet.has(origin),
      })),
      local: {
        isAvailable,
        state: status?.state ?? "none",
        version: status?.version ?? null,
        address: current === now.local ? (status?.address ?? null) : null,
        data: current === now.local ? (status?.data ?? null) : null,
        problem: status?.problem ?? null,
      },
      askOnLaunch: now.askOnLaunch,
    };
  });

  const tellDesktopOf = (app: OpenApp) =>
    Effect.flatMap(desktopFor(app.server), (info) => app.window.tell(DesktopNews, info));

  const tellDesktop = Effect.flatMap(apps.all, (all) =>
    Effect.forEach(
      all.filter(({ isHeedingDesktop }) => isHeedingDesktop),
      tellDesktopOf,
      { discard: true },
    ),
  );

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
    const now = yield* Clock.currentTimeMillis;
    yield* kept.change((before) => withServer(before, server, now));
  });

  const closeAll = Effect.fnUntraced(function* (isWanted: (app: OpenApp) => boolean) {
    yield* Effect.forEach((yield* apps.all).filter(isWanted), ({ window }) => window.close, { discard: true });
  });

  const mainWindow = Effect.gen(function* () {
    const openPage = yield* page.window;
    if (Option.isSome(openPage)) {
      return openPage.value;
    }
    const all = yield* apps.all;
    return (all.findLast(({ isOfApp }) => isOfApp) ?? all.at(-1))?.window;
  });

  const change = Effect.fn("Apps.change")(function* (server: Server, path = "/") {
    const instead = yield* mainWindow;
    yield* choose(server);
    yield* open(server, { address: `${server}${path}`, ...(instead === undefined ? {} : { instead }) });
    yield* page.close;
    yield* closeAll((app) => app.server !== server);
    yield* tellDesktop;
  });

  /**
   * Opens the server on this computer. If it runs, that takes a moment, and what is newer comes meanwhile. Else the
   * shell's own page has it started, and shows how that goes.
   */
  const openLocal = Effect.fnUntraced(function* (server: Server, next?: Link, reuse?: OpenWindow) {
    const target = reuse ?? (yield* mainWindow);
    if (!(yield* local.isRunning)) {
      yield* page.open({ isBringing: true, next, reuse: target });
      return;
    }
    yield* local
      .bring(() => Effect.void)
      .pipe(
        Effect.flatMap((at) => change(at, next?.path)),
        Effect.andThen(Effect.forkIn(local.update, scope)),
        Effect.catchTag("ServerProblem", ({ reason, detail }) =>
          page.open({ failed: { server, problem: { reason, detail } }, next, reuse: target }),
        ),
      );
  });

  const openOtherServer = Effect.gen(function* () {
    const reuse = yield* mainWindow;
    if (reuse !== undefined && !(yield* reuse.askLeave)) {
      return;
    }
    yield* page.open({ reuse });
  });

  const openLast = Effect.gen(function* () {
    const window = yield* mainWindow;
    if (window !== undefined) {
      yield* window.bringUp;
      return;
    }
    const { servers: known, local: own, askOnLaunch } = yield* kept.now;
    if (known.length > 1 && askOnLaunch) {
      yield* page.open();
      return;
    }
    const [server] = known;
    yield* server === undefined ? page.open() : server === own ? openLocal(server) : open(server);
  });

  const openLink = Effect.fn("Apps.openLink")(function* (link: Link) {
    const { servers: known } = yield* kept.now;
    const server = serverOf(link, known);
    if (server === undefined) {
      // Nobody has begun to sign in from here at a server that this shell does not know.
      yield* link.isSignIn === true
        ? openLast
        : page.open({ offered: link.host, next: link, reuse: yield* mainWindow });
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
          page.open({ failed: { server, problem: { reason, detail } }, reuse: window }),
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

  const switchServer = Effect.fnUntraced(function* (raw: string, from: OpenApp) {
    const decoded = decodeServer(raw);
    if (Option.isNone(decoded)) {
      return;
    }
    const target = decoded.value;
    const { servers: known, local: own } = yield* kept.now;
    if (!known.includes(target) || target === from.server) {
      return;
    }
    if (!(yield* from.window.askLeave)) {
      return;
    }
    if (target === own) {
      yield* openLocal(target, undefined, from.window);
    } else if (yield* servers.needsRestart(target)) {
      yield* choose(target);
      yield* servers.restart(undefined);
    } else {
      yield* change(target);
    }
  });

  const runLocalAction = Effect.fnUntraced(function* (
    action: "open" | "start" | "stop" | "restart" | "remove" | "log",
    from: OpenApp,
  ) {
    const { local: own } = yield* kept.now;
    switch (action) {
      case "open":
        if (own !== null && from.server === own) {
          return;
        }
        if (!(yield* from.window.askLeave)) {
          return;
        }
        if (own !== null) {
          yield* openLocal(own, undefined, from.window);
        } else if (yield* local.isThere) {
          yield* page.open({ isBringing: true, reuse: from.window });
        }
        return;
      case "start":
        yield* Effect.ignore(local.start);
        yield* tellDesktop;
        return;
      case "stop":
        yield* Effect.ignore(local.stop);
        yield* tellDesktop;
        return;
      case "restart":
        yield* Effect.ignore(local.restart);
        yield* tellDesktop;
        return;
      case "log":
        yield* local.showLog;
        return;
      case "remove": {
        // The shell itself confirms removal so an untrusted server page cannot uninstall Loft silently.
        if (!(yield* from.window.confirm(REMOVE_LOCAL))) {
          return;
        }
        const removed = yield* Effect.isSuccess(yield* Effect.exit(local.remove));
        if (!removed) {
          yield* tellDesktop;
          return;
        }
        if (own !== null) {
          yield* Effect.ignore(servers.forget(own));
        }
        if (own !== null && from.server === own) {
          yield* page.open({ reuse: from.window });
          yield* closeAll((app) => app.server === own);
        } else {
          if (own !== null) {
            yield* closeAll((app) => app.server === own);
          }
          yield* tellDesktop;
        }
        return;
      }
    }
  });

  return Apps.of({
    choose,
    change,
    close: (server) => closeAll((app) => app.server === server),
    openLink,
    openLast,
    openOtherServer,
    hear: Effect.fn("Apps.hear")(function* (message, sender) {
      const from = yield* apps.from(sender);
      if (from === undefined) {
        return;
      }
      const known = yield* kept.now;
      yield* Match.valueTags(message, {
        Unread: ({ count }) => electron.showUnread(count),
        Mode: ({ mode }) => showMode(mode),
        OtherServer: () =>
          Effect.flatMap(from.window.askLeave, (may) => (may ? page.open({ reuse: from.window }) : Effect.void)),
        SwitchServer: ({ server }) => switchServer(server, from),
        LocalAction: ({ action }) => runLocalAction(action, from),
        SetAskOnLaunch: ({ ask }) =>
          Effect.andThen(
            kept.change((now) => withAskOnLaunch(now, ask)),
            tellDesktop,
          ),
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
    hearHeedingDesktop: Effect.fn("Apps.hearHeedingDesktop")(function* (heeds, sender) {
      const from = yield* apps.from(sender);
      if (from !== undefined) {
        yield* apps.heedDesktop(sender.contents, heeds);
        yield* heeds ? tellDesktopOf(from) : Effect.void;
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
    tellComputer: Effect.flatMap(apps.all, (all) =>
      Effect.forEach(
        all.filter(({ isHeeding }) => isHeeding),
        tellOf,
        { discard: true },
      ),
    ),
    tellDesktop,
  });
});

export const AppsLive = Layer.effect(Apps, makeApps());
