import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpClient from "effect/http/HttpClient";

import { ApertureProblem, NEW_TAB } from "../Browser.ts";
import type { Browser, OpenTab } from "../Browser.ts";
import { Browsers } from "./Browsers.ts";
import type { Looking } from "./looking.ts";
import { Ports } from "./Ports.ts";
import { Servers } from "./Servers.ts";
import { openTab } from "./session.ts";
import type { SessionRoutes } from "./session.ts";
import { Tunnels } from "./Tunnels.ts";

/** For how long the same request opens the same tab. */
const SAME = Duration.minutes(10);

const refused = ({ message }: { readonly message: string }) =>
  new ApertureProblem({ reason: "Refused", detail: message });

/** Opens tabs, in the browser that is wanted, the one that was used last, or a new one. */
export const makeOpeningTabs = Effect.fn("makeOpeningTabs")(function* ({ look, closeIn }: Looking) {
  const servers = yield* Servers;
  const browsers = yield* Browsers;
  const ports = yield* Ports;
  const tunnels = yield* Tunnels;
  const http = yield* HttpClient.HttpClient;
  const withHttp = Effect.provideService(HttpClient.HttpClient, http);

  const openIn = (routes: SessionRoutes, url: string, phone = false) =>
    openTab(routes, url, { keepOpen: true, ...(phone ? { phone } : {}) }).pipe(
      withHttp,
      Effect.catchTag("ToolFailure", refused),
    );

  /** A person who goes to a port of an environment opens it by that. Its page says itself what is in the way. */
  const ready = Effect.fnUntraced(
    function* (browser: Browser, url: string | null) {
      const meant = url === null ? undefined : yield* ports.meant(browser.projectId, url);
      if (meant !== undefined && !(meant.mayGo && browser.isMade)) {
        yield* ports.open(meant);
      }
      yield* tunnels.use(browser);
    },
    (effect) => Effect.ignore(effect),
  );

  const openOnce = Effect.fnUntraced(function* ({ projectId, browserId, url, isOnPhone }: OpenTab) {
    const usable = new Set((yield* servers.usableIn(projectId)).map(({ id }) => id));
    const all = (yield* browsers.ofProject(projectId)).filter(({ serverId }) => usable.has(serverId));
    const inNew = Effect.gen(function* () {
      const browser = yield* browsers.create(projectId);
      const routes = yield* browsers.reach(browser);
      // It begins with a tab that nobody has used.
      const [first] = yield* look(browser, routes);
      if (url === null && first !== undefined) {
        return { id: browser.id, tab: first.tab };
      }
      yield* ready(browser, url);
      const tab = yield* openIn(routes, url ?? NEW_TAB, isOnPhone);
      if (first !== undefined) {
        yield* closeIn(routes, first.tab);
      }
      yield* look(browser, routes);
      return { id: browser.id, tab };
    });
    const chosen = browserId === null ? all[0] : all.find(({ id }) => id === browserId);
    if (chosen === undefined) {
      return browserId === null
        ? yield* inNew
        : yield* new ApertureProblem({ reason: "Missing", detail: "This browser is gone" });
    }
    return yield* Effect.gen(function* () {
      const routes = yield* browsers.reach(chosen, { resume: true });
      yield* ready(chosen, url);
      const tab = yield* openIn(routes, url ?? NEW_TAB, isOnPhone);
      yield* look(chosen, routes);
      return { id: chosen.id, tab };
    }).pipe(
      // The person asked for a tab, and not for this browser, which Aperture has lost.
      Effect.catchTag("ApertureProblem", (problem) =>
        browserId === null && problem.reason === "Missing" ? inNew : Effect.fail(problem),
      ),
    );
  });
  const scope = yield* Effect.scope;
  // It goes on without who asked first: a page that is loaded again asks for the same tab once more.
  const opened = yield* Cache.make({
    lookup: (wanted: OpenTab) => Effect.forkIn(openOnce(wanted), scope),
    capacity: 100,
    timeToLive: SAME,
  });

  return {
    openIn,
    /** Once for the same request, however often it comes. */
    open: Effect.fn("Tabs.open")(function* (wanted: OpenTab) {
      const opening = yield* Cache.get(opened, wanted);
      return yield* Fiber.join(opening).pipe(Effect.tapError(() => Cache.invalidate(opened, wanted)));
    }),
  };
});
