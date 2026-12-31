import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { originNow } from "../site/originNow.ts";
import { Site } from "../site/Site.ts";
import type { SignedInTo } from "./startedSignIns.ts";

type Kind = SignedInTo["_tag"];
/** As they are called since before: a sign-in that is open during an update goes on. */
const COOKIES: Readonly<Record<Kind, string>> = { McpServer: "mcp", Service: "connections" };

/**
 * Tells apart the browser that started a sign-in when it comes back. The session's cookie cannot: it is not sent when
 * another site leads here. This one is, for a page that is opened and nothing else, and it is good for nothing else.
 */
const browserCookie = ({ cookie }: Site["Service"], of: Kind) => ({
  name: `${cookie.name}-${COOKIES[of]}`,
  options: {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: cookie.secure,
    maxAge: Duration.hours(1),
  } as const,
});

/** The secret this browser has from starting a sign-in. Several may be started at once, in several tabs. */
export const knownBrowser = Effect.fnUntraced(function* (of: Kind) {
  const { cookies } = yield* HttpServerRequest.HttpServerRequest;
  return cookies[browserCookie(yield* Site, of).name];
});

/** Has the browser keep its secret, with the answer to the request it is making. */
export const rememberBrowser = Effect.fnUntraced(function* (of: Kind, browser: string) {
  const { name, options } = browserCookie(yield* Site, of);
  yield* HttpEffect.appendPreResponseHandler((_request, response) =>
    Effect.orDie(HttpServerResponse.setCookie(response, name, browser, options)),
  );
});

/** What the callback was asked with. */
export const callbackNow = Effect.gen(function* () {
  const { url } = yield* HttpServerRequest.HttpServerRequest;
  return new URL(url, yield* originNow).searchParams;
});

/** The address of the callback has the code in it, which no other page should be told. */
export const UNTOLD = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

/** Leads the browser from the callback back into the app, whose own requests are signed in again. */
export const leadBack = (url: string) =>
  HttpServerResponse.redirect(url, {
    status: 303,
    headers: UNTOLD,
  });
