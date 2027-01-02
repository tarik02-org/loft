import { nextIn, ORDER, stateIn } from "@loft/domain/Onboarding";
import type { WhereState } from "@loft/domain/Onboarding";
import * as PercentCode from "@loft/utils/PercentCode";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { ShownChanged } from "./contract.ts";
import type { Shown } from "./contract.ts";
import { ElectronSession } from "./electron/ElectronSession.ts";
import { ElectronWindow } from "./electron/ElectronWindow.ts";
import type { OpenWindow } from "./electron/ElectronWindow.ts";
import { KeptStore } from "./KeptStore.ts";
import { serverOf } from "./link.ts";
import type { Link } from "./link.ts";
import { LocalServer } from "./LocalServer.ts";
import { OwnPage } from "./OwnPage.ts";
import type { OwnPageOptions } from "./OwnPage.ts";
import { OWN, PAGES_ORIGIN, PAGES_SCHEME } from "./pages.ts";
import type { Server } from "./address.ts";

interface Page extends Pick<Shown, "failed" | "offered" | "isBringing"> {
  readonly window: OpenWindow;
  attempt?: symbol;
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
  const pages = new Map<number, Page>();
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
    const onboarding = (yield* kept.now).onboarding ?? {};
    const step = offered === null ? nextIn(onboarding) : undefined;
    return step === undefined || !hasLocal
      ? null
      : {
          step,
          chosen: CHOSEN[stateIn(onboarding, step)._tag],
          nth: ORDER.indexOf(step) + 1,
          of: ORDER.length,
        };
  });

  const serve = Effect.andThen(
    // They copy what went wrong, and have no use for anything else.
    session.guard(OWN, (permission) => permission === "clipboard-sanitized-write"),
    session.serve(OWN, PAGES_SCHEME, fileAt),
  );

  const open = Effect.fn("OwnPage.open")(function* ({
    failed = null,
    offered = null,
    isBringing = false,
    next,
    reuse,
  }: OwnPageOptions = {}) {
    const window = yield* windows.open({
      reuse,
      partition: OWN,
      width: 600,
      height: 580,
      minWidth: 480,
      minHeight: 520,
      isFrameless: true,
      preload: "pagePreload",
      mayGo: () => false,
      hear: ({ _tag }, own) =>
        _tag === "Closed"
          ? Effect.sync(() => {
              pages.delete(own.contents);
            })
          : Effect.void,
    });
    pages.set(window.contents, { window, failed, offered, isBringing, next });
    yield* window.load(`${PAGES_ORIGIN}/`);
  });

  const hasOthers = Effect.fnUntraced(function* (window: OpenWindow) {
    return yield* Effect.sync(() => [...pages.values()].some((page) => page.window !== window));
  });

  const last = Effect.sync(() => [...pages.values()].at(-1)?.window);

  const windowFor = Effect.fnUntraced(function* (contents: number) {
    return yield* Effect.sync(() => pages.get(contents)?.window);
  });

  const shownTo = Effect.fn("OwnPage.shownTo")(function* (contents: number) {
    const { servers, pinnedServers, lastUsed, askOnLaunch, local } = yield* kept.now;
    const shown = pages.get(contents);
    if (shown === undefined) {
      return Option.none();
    }
    const hasLocal = yield* localServer.isThere;
    const { doing, problem } = yield* localServer.now;
    const localStatus = hasLocal && local !== null && doing === null ? yield* localServer.status : null;
    const localState = doing ?? localStatus?.state ?? "none";
    const { failed, offered, isBringing } = shown;
    return Option.some({
      servers,
      pinnedServers,
      lastUsed,
      askOnLaunch,
      local,
      hasLocal,
      localState,
      localProblem: problem ?? (localState === "failing" ? (localStatus?.problem ?? null) : null),
      failed,
      offered,
      isBringing,
      onboarding: yield* onboardingFor(shown, hasLocal),
    });
  });

  const tellChanged = Effect.suspend(() =>
    Effect.forEach([...pages.values()], ({ window }) => window.tell(ShownChanged, null), { discard: true }),
  );

  const nextInInPage = Effect.fnUntraced(function* (contents: number, server: Server) {
    return yield* Effect.sync(() => {
      const next = pages.get(contents)?.next;
      return next !== undefined && serverOf(next, [server]) === server ? next : undefined;
    });
  });

  const beginLocal = Effect.fnUntraced(function* (contents: number) {
    return yield* Effect.sync(() => {
      const page = pages.get(contents);
      if (page === undefined) {
        return undefined;
      }
      page.attempt = Symbol();
      return page.attempt;
    });
  });

  const cancelLocal = Effect.fnUntraced(function* (contents: number) {
    return yield* Effect.sync(() => {
      const page = pages.get(contents);
      if (page !== undefined) {
        delete page.attempt;
      }
    });
  });

  const isCurrentLocal = Effect.fnUntraced(function* (contents: number, token: symbol) {
    return yield* Effect.sync(() => pages.get(contents)?.attempt === token);
  });

  return OwnPage.of({
    serve,
    open,
    hasOthers,
    last,
    windowFor,
    shownTo,
    tellChanged,
    nextIn: nextInInPage,
    beginLocal,
    cancelLocal,
    isCurrentLocal,
  });
});

export const OwnPageLive = Layer.effect(OwnPage, makeOwnPage());
