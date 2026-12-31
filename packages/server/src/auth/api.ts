import { CookieApi } from "@loft/domain/CookieApi";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { originIn } from "../site/originNow.ts";
import { Site } from "../site/Site.ts";
import { Auth, Caller } from "./Auth.ts";
import type { Issued } from "./Auth.ts";
import { currentSession } from "./currentSession.ts";
import { ProgramSignIns } from "./ProgramSignIns.ts";

export const authApi = HttpApiBuilder.group(CookieApi, "auth", (handlers) =>
  Effect.gen(function* () {
    const auth = yield* Auth;
    const site = yield* Site;
    const { name, secure } = site.cookie;
    // Sent for requests of our own pages only, also when a link elsewhere leads here: the app asks for all it shows.
    const cookie = { path: "/", httpOnly: true, sameSite: "strict", secure } as const;

    const visitor = Effect.map(HttpServerRequest.HttpServerRequest, site.visitorOf);
    const origin = originIn(site);
    const giveCookie = ({ secret, expiresAt }: Issued) =>
      HttpEffect.appendPreResponseHandler((_request, response) =>
        Effect.orDie(
          HttpServerResponse.setCookie(response, name, Redacted.value(secret), { ...cookie, expires: expiresAt }),
        ),
      );

    return handlers
      .handle(
        "status",
        Effect.fnUntraced(function* () {
          const { identity } = yield* Caller;
          const { password, passkeys } = yield* auth.status(new URL(yield* origin).hostname);
          const state = identity !== undefined ? "signedIn" : password ? "signedOut" : "new";
          return {
            state,
            passkeys,
            ...(identity?._tag === "Session" ? { until: identity.until } : {}),
            ...(auth.isOwnComputer ? { isOwnComputer: true as const } : {}),
            ...(identity !== undefined && !password ? { hasNoPassword: true as const } : {}),
          } as const;
        }),
      )
      .handle("setUp", ({ payload }) =>
        Effect.flatMap(
          Effect.flatMap(visitor, (from) => auth.setUp(payload, from)),
          giveCookie,
        ),
      )
      .handle("signIn", ({ payload }) =>
        Effect.flatMap(
          Effect.flatMap(visitor, (from) => auth.signIn(payload, from)),
          giveCookie,
        ),
      )
      .handle("signInHere", ({ payload }) =>
        Effect.flatMap(
          Effect.flatMap(visitor, (from) => auth.signInHere(payload, from)),
          giveCookie,
        ),
      )
      .handle(
        "signInApp",
        Effect.fnUntraced(function* ({ payload }) {
          const { secret, expiresAt } = yield* auth.signIn(payload, yield* visitor);
          return { secret: Redacted.value(secret), expiresAt: expiresAt.getTime() };
        }),
      )
      .handle(
        "challenge",
        Effect.fnUntraced(function* () {
          return { challenge: yield* auth.challenge, host: new URL(yield* origin).hostname };
        }),
      )
      .handle(
        "signInWithPasskey",
        Effect.fnUntraced(function* ({ payload }) {
          yield* giveCookie(yield* auth.signInWithPasskey(payload, yield* origin, yield* visitor));
        }),
      )
      .handle(
        "signOut",
        Effect.fnUntraced(function* () {
          yield* auth.endSession(yield* currentSession);
          yield* HttpEffect.appendPreResponseHandler((_request, response) =>
            Effect.orDie(HttpServerResponse.expireCookie(response, name, cookie)),
          );
        }),
      )
      .handle("setPassword", ({ payload }) => auth.setPassword(payload))
      .handle(
        "changePassword",
        Effect.fnUntraced(function* ({ payload }) {
          yield* auth.changePassword(payload, yield* currentSession, yield* visitor);
        }),
      )
      .handle(
        "sessions",
        Effect.fnUntraced(function* () {
          const current = yield* currentSession;
          return (yield* auth.sessions).map((session) =>
            Object.assign({}, session, { current: session.id === current }),
          );
        }),
      )
      .handle("endOtherSessions", () => Effect.flatMap(currentSession, auth.endOtherSessions))
      .handle("endSession", ({ params }) => auth.endSession(params.sessionId))
      .handle("passkeys", () => auth.passkeys)
      .handle("addPasskey", ({ payload }) => Effect.flatMap(origin, (from) => auth.addPasskey(payload, from)))
      .handle("removePasskey", ({ params }) => auth.removePasskey(params.passkeyId))
      .handle("tokens", () => auth.tokens)
      .handle("createToken", ({ payload }) => auth.createToken(payload))
      .handle("changeLimits", ({ params, payload }) => auth.changeLimits(params.tokenId, payload.limits))
      .handle("removeToken", ({ params }) => auth.removeToken(params.tokenId));
  }),
);

export const programsApi = HttpApiBuilder.group(CookieApi, "programs", (handlers) =>
  Effect.gen(function* () {
    const programs = yield* ProgramSignIns;
    const site = yield* Site;
    const origin = originIn(site);
    return handlers
      .handle("look", ({ payload }) => Effect.flatMap(origin, (at) => programs.look(payload.query, at)))
      .handle("agree", ({ payload }) => Effect.flatMap(origin, (at) => programs.agree(payload, at)))
      .handle("waiting", () => programs.waiting)
      .handle("letIn", ({ payload }) => programs.letIn(payload))
      .handle("refuse", ({ payload }) => programs.refuse(payload.code));
  }),
);
