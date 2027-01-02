import { ask } from "@loft/database/Store";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Semaphore from "effect/Semaphore";

import type { Browser, BrowserId } from "../Browser.ts";
import { closeTab, targetsOf } from "./session.ts";
import type { SessionRoutes } from "./session.ts";
import { TabStore } from "./TabStore.ts";

/** Looks at the tabs of browsers, and writes down which are there, which were closed, and closes those nobody wants. */
export const makeLooking = Effect.fn("makeLooking")(function* () {
  const store = yield* TabStore;
  const http = yield* HttpClient.HttpClient;
  const withHttp = Effect.provideService(HttpClient.HttpClient, http);
  /** One look at a browser after the other, or an older answer would undo a newer one. */
  const turns = new Map<BrowserId, Semaphore.Semaphore>();
  const turnOf = (id: BrowserId) => {
    const turn = turns.get(id) ?? Semaphore.makeUnsafe(1);
    turns.set(id, turn);
    return turn;
  };

  const closeIn = (routes: SessionRoutes, tab: number) =>
    closeTab(routes, tab).pipe(
      withHttp,
      // It is gone, which is all that was wanted. If it is not, the next look tries again.
      Effect.ignore,
    );
  const look = Effect.fn("Tabs.look")(
    function* ({ id }: Browser, routes: SessionRoutes) {
      // Before the browser is asked: what is known by then and not in its answer was closed.
      const before = yield* ask(store.ofBrowser(id));
      const known = new Map(before.map((row) => [row.tab, row]));
      const targets = yield* targetsOf(routes).pipe(withHttp);
      const there = new Set(targets.map(({ tab }) => tab));
      const wanted = targets.filter(({ tab }) => known.get(tab)?.isUnwanted !== true);
      const news = wanted.filter(({ tab, title, url }) => {
        const row = known.get(tab);
        return row === undefined || !row.isOpen || row.title !== title || row.url !== url;
      });
      const gone = before.filter(({ tab, isOpen, isUnwanted }) => (isOpen || isUnwanted) && !there.has(tab));
      if (news.length > 0 || gone.length > 0) {
        yield* ask(
          store.seen(
            id,
            news,
            gone.map(({ tab }) => tab),
          ),
        );
      }
      yield* Effect.forEach(
        targets.filter((target) => !wanted.includes(target)),
        ({ tab }) => closeIn(routes, tab),
        { discard: true },
      );
      return wanted;
    },
    (effect, { id }) => turnOf(id).withPermit(effect),
  );

  return { look, closeIn };
});
export type Looking = Effect.Success<ReturnType<typeof makeLooking>>;
