import { connection } from "@loft/client/connection/connection";
import { APP_BUILD } from "@loft/domain/Update";
import { log } from "@loft/client/telemetry/log";
import { makeRunning } from "@loft/utils/byItself";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Schema from "effect/Schema";
import { createStore, useStore } from "zustand";

import { mayReload } from "#/connection/mayReload.ts";
import { entryOf, KEPT_AS, MISSING } from "#/connection/reloads.ts";
import { apiOf } from "#/connection/served.ts";

const Reloads = Schema.fromJsonString(Schema.Array(Schema.Struct({ version: Schema.String, at: Schema.Finite })));
const decodeReloads = Schema.decodeUnknownOption(Reloads);
const encodeReloads = Schema.encodeSync(Reloads);
/** Two servers that answer in turns could else send it to and fro. */
const APART_MS = 60_000;
/** The same for a page that somebody has used: both may be there for as long as one waits for its agents. */
const LONG_APART_MS = 60 * 60_000;
/** A page that was opened longer ago shows something that a person came for. */
const FRESH_MS = 60_000;

/** What the server understands by now, where that is not what this page says; and which of these a person has put away. */
export const misfits = createStore<{ readonly api: string | undefined; readonly putAway: string | undefined }>(() => ({
  api: undefined,
  putAway: undefined,
}));
export const useIsOutdated = (): boolean =>
  useStore(misfits, ({ api, putAway }) => api !== undefined && api !== putAway);
export const putAwayOutdated = (): void => {
  misfits.setState(({ api }) => ({ putAway: api }));
};

/** Past the worker and what the browser has kept, as only the server knows which version it has. */
const servedPage = (signal: AbortSignal) =>
  fetch("/", { cache: "no-store", signal }).then((answer) =>
    (answer.ok ? answer.text() : Promise.resolve("")).then((text) => ({
      page: new DOMParser().parseFromString(text, "text/html"),
      isOfAgent: answer.headers.has(APP_BUILD),
    })),
  );
/** Whether this page is of a build that an agent has made, once it was seen at the server. */
let isThisOfAgent = false;

/** Whether no server has a file any more. */
const isGone = (path: string, signal: AbortSignal) =>
  fetch(path, { method: "HEAD", cache: "no-store", signal }).then(({ status }) => status === 404);

/** Whether nothing is lost with the page: it was just opened, maybe from what the browser had kept, and nobody has touched it. */
const isUntouched = () => performance.now() < FRESH_MS && !navigator.userActivation.hasBeenActive;

/** Answers whether it does: not for a version that this tab had a short while ago. */
const loadAgain = Effect.fnUntraced(function* (
  version: string,
  why: string,
  apart: number,
  leaves: ReadonlyArray<string> = [],
) {
  const before = yield* Effect.orElseSucceed(
    Effect.fromOption(decodeReloads(sessionStorage.getItem(KEPT_AS))),
    (): typeof Reloads.Type => [],
  );
  const now = yield* Clock.currentTimeMillis;
  if (before.some((one) => one.version === version && now - one.at < apart)) {
    return false;
  }
  sessionStorage.setItem(
    KEPT_AS,
    encodeReloads([...before, ...[...leaves, version].map((one) => ({ version: one, at: now }))]),
  );
  log.info(why);
  window.location.reload();
  return true;
});

/**
 * Compares this page with the one that the server has now. Where they do not understand each other any more, a part of
 * this one is gone, or one of them is the build of an agent, a page that nobody has touched yet is loaded again. Any other
 * is so once it is free: nobody works in it, and nothing is lost with it. Until then it goes on, and says it if they do not
 * understand each other. Answers whether it waits for that.
 */
export const compare = Effect.fnUntraced(function* (missing?: string, isFree: () => boolean = () => false) {
  const { page, isOfAgent } = yield* Effect.tryPromise(servedPage);
  const [own, served] = [apiOf(document), apiOf(page)];
  const version = entryOf(page);
  if (own === undefined || served === undefined || version === undefined) {
    return false;
  }
  const before = entryOf(document);
  const isSame = version === before;
  isThisOfAgent = isSame ? isOfAgent : isThisOfAgent;
  // What an agent has made is there to be looked at, and what it took the place of is wanted back.
  const isWanted = !isSame && (isOfAgent || isThisOfAgent);
  misfits.setState({ api: own !== served ? served : isWanted ? version : undefined });
  if (
    isUntouched() &&
    (own !== served ||
      isWanted ||
      (missing !== undefined && (yield* Effect.tryPromise((signal) => isGone(missing, signal)))))
  ) {
    yield* loadAgain(version, "The page was just opened and does not fit the server, so it is loaded again", APART_MS);
    return false;
  }
  if (isSame || !isFree()) {
    return !isSame;
  }
  const leaves = before === undefined ? [] : [before];
  yield* loadAgain(version, "Loft was updated, so the page is loaded again", LONG_APART_MS, leaves);
  return false;
});

/** Between two looks. Much may not be readable at once, or again and again. */
const PAUSE = "10 seconds";
/** Two servers may answer in turns: the page may be from the one that goes. */
const ONCE_MORE = "1 minute";
/** How often a page that waits to be loaded again looks whether it may. */
const LOOKS = "5 seconds";

export const followingUpgrades = Effect.fnUntraced(function* (isFree: () => boolean) {
  const isWanted = yield* Latch.make();
  let missing: string | undefined;
  let isWaiting = false;
  /** With the path of a file that did not come, if it was that. */
  const want = (file?: string) => {
    missing = file ?? missing;
    isWanted.openUnsafe();
  };
  const look = Effect.gen(function* () {
    yield* isWanted.await;
    isWanted.closeUnsafe();
    const file = missing;
    missing = undefined;
    // Without an answer the page says itself what it could not load or read, and waits as before.
    isWaiting = yield* Effect.orElseSucceed(compare(file, isFree), () => isWaiting);
    yield* Effect.sleep(PAUSE);
  });
  /** For a page that waits: the server is asked once more, as it may be long since. */
  const lookIfFree = () => {
    if (isWaiting && isFree()) {
      want();
    }
  };
  return {
    want,
    lookIfFree,
    /** The server that answers from now on may be another one. */
    connected: Effect.andThen(
      Effect.sync(() => {
        want();
      }),
      Effect.delay(
        Effect.sync(() => {
          want();
        }),
        ONCE_MORE,
      ),
    ),
    follow: Effect.raceFirst(Effect.forever(look), Effect.forever(Effect.delay(Effect.sync(lookIfFree), LOOKS))),
  };
});
const upgrades = Effect.runSync(followingUpgrades(() => connection.getState().isConnected && mayReload()));

/** To be called when this page and the server do not understand each other, or the server has another app. */
export const lookForNewer = (): void => {
  upgrades.want();
};

/** Says that this tab had a page which could not begin: nothing was there then to say it. */
export const tellOfMissing = (): void => {
  const file = sessionStorage.getItem(MISSING);
  if (file !== null) {
    sessionStorage.removeItem(MISSING);
    log.error("The page could not begin, as a file did not come", { error: file });
  }
};

/** The file that an import could not get. Not every browser names it. */
export const fileIn = (message: string): string | undefined => /\/assets\/[^\s"'()]+/.exec(message)?.[0];

/** Looks whenever there is a connection again, or a part did not come. For the first files, `page/firstFiles.ts` does it. */
export const followUpgrades: Effect.Effect<never> = Effect.gen(function* () {
  const run = yield* makeRunning();
  const heed = ({ payload }: VitePreloadErrorEvent) => {
    upgrades.want(fileIn(payload.message));
  };
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      window.addEventListener("vite:preloadError", heed);
      document.addEventListener("visibilitychange", upgrades.lookIfFree);
      return connection.subscribe((now, before) => {
        if (now.isConnected && !before.isConnected) {
          run(upgrades.connected);
        }
      });
    }),
    (leave) =>
      Effect.sync(() => {
        window.removeEventListener("vite:preloadError", heed);
        document.removeEventListener("visibilitychange", upgrades.lookIfFree);
        leave();
      }),
  );
  return yield* upgrades.follow;
}).pipe(Effect.scoped);
