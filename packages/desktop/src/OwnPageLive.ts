import { nextIn, ORDER, stateIn } from "@loft/domain/Onboarding";
import type { WhereState } from "@loft/domain/Onboarding";
import * as PercentCode from "@loft/utils/PercentCode";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";

import type { Shown } from "./contract.ts";
import { ElectronSession } from "./electron/ElectronSession.ts";
import { ElectronWindow } from "./electron/ElectronWindow.ts";
import type { OpenWindow } from "./electron/ElectronWindow.ts";
import { boundsFor, onboardingOf } from "./Kept.ts";
import { KeptStore } from "./KeptStore.ts";
import { serverOf } from "./link.ts";
import type { Link } from "./link.ts";
import { LocalServer } from "./LocalServer.ts";
import { OwnPage } from "./OwnPage.ts";
import type { OwnPageOptions } from "./OwnPage.ts";
import { OWN, PAGES_ORIGIN, PAGES_SCHEME } from "./pages.ts";

interface Page extends Pick<Shown, "failed" | "offered" | "isBringing"> {
  readonly window: OpenWindow;
  readonly next: Link | undefined;
}

const CHOSEN = { Asking: null, Here: "here", There: "there", Done: null } as const satisfies Record<
  WhereState["_tag"],
  "here" | "there" | null
>;

export const makeOwnPage = Effect.fn("makeOwnPage")(function* () {
  const path = yield* Path.Path;
  const session = yield* ElectronSession;
  const windows = yield* ElectronWindow;
  const kept = yield* KeptStore;
  const localServer = yield* LocalServer;
  const page = yield* Ref.make(Option.none<Page>());
  const localAttempt = yield* Ref.make<{ readonly token: number; readonly contents: number | undefined }>({
    token: 0,
    contents: undefined,
  });
  const files = path.join(import.meta.dirname, "../pages");

  /** The file of a page. A path that leads out of the folder has none, nor one that nobody could have written. */
  const fileAt = (asked: string) =>
    PercentCode.decode(asked === "/" ? "/index.html" : asked).pipe(
      Option.flatMap((name) => path.resolveWithin(files, name.replace(/^\/+/, ""))),
      Option.match({ onNone: () => Effect.fail(undefined), onSome: path.toFileUrl }),
      Effect.option,
    );

  /** Whoever comes by a link has said already which server they want, and without a program there is nothing to choose. */
  const onboardingFor = Effect.fnUntraced(function* ({ offered }: Page, hasLocal: boolean) {
    const onboarding = onboardingOf(yield* kept.now);
    const step = onboarding === undefined || offered !== null ? undefined : nextIn(onboarding);
    return onboarding === undefined || step === undefined || !hasLocal
      ? null
      : {
          step,
          chosen: CHOSEN[stateIn(onboarding, step)._tag],
          nth: ORDER.indexOf(step) + 1,
          of: ORDER.length,
        };
  });

  const close = Effect.flatMap(
    Ref.get(page),
    Option.match({ onNone: () => Effect.void, onSome: ({ window }) => window.close }),
  );

  return OwnPage.of({
    serve: Effect.andThen(
      // They copy what went wrong, and have no use for anything else.
      session.guard(OWN, (permission) => permission === "clipboard-sanitized-write"),
      session.serve(OWN, PAGES_SCHEME, fileAt),
    ),
    open: Effect.fn("OwnPage.open")(function* ({
      failed = null,
      offered = null,
      isBringing = false,
      next,
      reuse,
    }: OwnPageOptions = {}) {
      const before = yield* Ref.get(page);
      const target = reuse ?? Option.getOrUndefined(before)?.window;
      const { place } = yield* kept.now;
      const { width, height, ...corner } = boundsFor(place, yield* windows.screens);
      const window = yield* windows.open({
        reuse: target,
        partition: OWN,
        ...corner,
        width,
        height,
        minWidth: 360,
        minHeight: 320,
        isFrameless: true,
        preload: "pagePreload",
        mayGo: () => false,
        hear: ({ _tag }, own) =>
          _tag === "Closed"
            ? Ref.update(
                page,
                Option.filter((shown) => shown.window !== own),
              )
            : Effect.void,
      });
      yield* Ref.set(page, Option.some({ window, failed, offered, isBringing, next }));
      yield* Ref.update(localAttempt, ({ token }) => ({ token: token + 1, contents: undefined }));
      if (Option.isSome(before) && before.value.window !== target) {
        yield* before.value.window.close;
      }
      if (target === undefined && place?.isMaximized === true) {
        yield* window.maximize;
      }
      yield* window.load(`${PAGES_ORIGIN}/`);
    }),
    window: Effect.map(
      Ref.get(page),
      Option.map(({ window }) => window),
    ),
    shownTo: Effect.fn("OwnPage.shownTo")(function* (contents) {
      const { servers, pinnedServers, lastUsed, askOnLaunch, local } = yield* kept.now;
      const shown = Option.filter(yield* Ref.get(page), ({ window }) => window.contents === contents);
      if (Option.isNone(shown)) {
        return Option.none();
      }
      const hasLocal = yield* localServer.isThere;
      const localStatus = hasLocal && local !== null ? yield* localServer.status : null;
      const { failed, offered, isBringing } = shown.value;
      return Option.some({
        servers,
        pinnedServers,
        lastUsed,
        askOnLaunch,
        local,
        hasLocal,
        localState: localStatus?.state ?? "none",
        failed,
        offered,
        isBringing,
        onboarding: yield* onboardingFor(shown.value, hasLocal),
      });
    }),
    nextIn: (server) =>
      Effect.map(Ref.get(page), (shown) => {
        const next = Option.getOrUndefined(shown)?.next;
        return next !== undefined && serverOf(next, [server]) === server ? next : undefined;
      }),
    beginLocal: (contents) =>
      Effect.gen(function* () {
        const shown = yield* Ref.get(page);
        if (Option.isNone(shown) || shown.value.window.contents !== contents) {
          return undefined;
        }
        return yield* Ref.modify(localAttempt, ({ token }) => [token + 1, { token: token + 1, contents }]);
      }),
    cancelLocal: (contents) =>
      Ref.update(localAttempt, (now) =>
        now.contents === contents ? { token: now.token + 1, contents: undefined } : now,
      ),
    isCurrentLocal: (token) =>
      Effect.gen(function* () {
        const shown = yield* Ref.get(page);
        const now = yield* Ref.get(localAttempt);
        return Option.isSome(shown) && now.token === token && now.contents === shown.value.window.contents;
      }),
    close,
  });
});

export const OwnPageLive = Layer.effect(OwnPage, makeOwnPage());
