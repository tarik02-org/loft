import { ask } from "@loft/database/Store";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";

import { siteOf } from "../Browser.ts";
import type { ApertureProblem, BrowserId, TabRef } from "../Browser.ts";
import { quietly } from "./quietly.ts";
import { iconOf, targetsOf } from "./session.ts";
import type { SessionRoutes } from "./session.ts";
import { TabStore } from "./TabStore.ts";

/** Has the icons of sites, which their browsers have fetched. */
export const makeIcons = Effect.fn("makeIcons")(function* (
  running: (id: BrowserId) => Effect.Effect<{ readonly routes: SessionRoutes } | undefined, ApertureProblem>,
) {
  const store = yield* TabStore;
  const http = yield* HttpClient.HttpClient;
  const withHttp = Effect.provideService(HttpClient.HttpClient, http);

  return Effect.fn("Tabs.icon")(function* ({ id, tab }: TabRef) {
    const site = siteOf((yield* ask(store.get({ id, tab })))?.url ?? "");
    if (site === undefined) {
      return null;
    }
    const kept = yield* ask(store.icon(id, site));
    if (kept !== undefined) {
      return kept;
    }
    const found = yield* running(id).pipe(quietly("An icon was not asked for", id));
    if (found === undefined) {
      return null;
    }
    const { icon, targets } = (yield* Effect.all({
      icon: iconOf(found.routes, tab),
      targets: targetsOf(found.routes),
    }).pipe(withHttp, quietly("An icon did not come", id))) ?? { icon: null, targets: [] };
    // The tab may show another site by now, and then the icon is that one's.
    if (siteOf(targets.find((target) => target.tab === tab)?.url ?? "") !== site) {
      return null;
    }
    if (icon !== null) {
      yield* ask(store.keepIcon(id, site, icon));
    }
    return icon;
  });
});
