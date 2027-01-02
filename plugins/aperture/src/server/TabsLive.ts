import { ask } from "@loft/database/Store";
import type { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";

import { NEW_TAB } from "../Browser.ts";
import type { BrowserId, TabRef } from "../Browser.ts";
import { Browsers } from "./Browsers.ts";
import { makeIcons } from "./icons.ts";
import { makeLooking } from "./looking.ts";
import { makeOpeningTabs } from "./openingTabs.ts";
import { quietly } from "./quietly.ts";
import { keepOpen, lastWatched } from "./session.ts";
import { Tabs } from "./Tabs.ts";
import { TabStore } from "./TabStore.ts";

export const makeTabs = Effect.fn("makeTabs")(function* () {
  const store = yield* TabStore;
  const browsers = yield* Browsers;
  const http = yield* HttpClient.HttpClient;
  const withHttp = Effect.provideService(HttpClient.HttpClient, http);
  const looking = yield* makeLooking();
  const { look, closeIn } = looking;
  const { open, openIn } = yield* makeOpeningTabs(looking);
  /** The routes of one that runs; nothing if it sleeps, is gone or does not answer. */
  const running = Effect.fnUntraced(function* (id: BrowserId) {
    const browser = yield* browsers.get(id);
    const routes = yield* browsers.awake(browser);
    return routes === null ? undefined : { browser, routes };
  });
  const icon = yield* makeIcons(running);

  const ofProject = Effect.fnUntraced(function* (id: ProjectId) {
    return yield* ask(store.ofProject(id));
  });

  const notice = Effect.fn("Tabs.notice")(function* (id: BrowserId) {
    const found = yield* running(id).pipe(quietly("A browser was not looked at", id));
    if (found !== undefined) {
      yield* look(found.browser, found.routes).pipe(quietly("A browser was not looked at", id));
    }
  });

  const last = Effect.fn("Tabs.last")(function* (id: BrowserId) {
    const browser = yield* browsers.get(id);
    const routes = yield* browsers.reach(browser);
    const targets = yield* look(browser, routes);
    const found = lastWatched(targets);
    if (found !== undefined) {
      return { id, tab: found.tab };
    }
    const tab = yield* openIn(routes, NEW_TAB);
    yield* look(browser, routes);
    return { id, tab };
  });

  const close = Effect.fn("Tabs.close")(function* ({ id, tab }: TabRef) {
    yield* browsers.get(id);
    yield* ask(store.close({ id, tab }));
    const found = yield* running(id);
    if (found !== undefined) {
      yield* closeIn(found.routes, tab);
    }
  });

  const keep = Effect.fn("Tabs.keep")(function* ({ id, tab }: TabRef) {
    const found = yield* running(id).pipe(quietly("A tab may close by itself", id));
    if (found !== undefined) {
      yield* keepOpen(found.routes, tab).pipe(withHttp, quietly("A tab may close by itself", id));
    }
  });

  return Tabs.of({ ofProject, look, open, notice, last, close, keep, icon });
});

export const TabsLive = Layer.effect(Tabs, makeTabs());
