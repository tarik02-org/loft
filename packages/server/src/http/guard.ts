import { APP_SCHEME } from "@loft/domain/Auth";
import { isOffText } from "@loft/domain/TurnedOff";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { Auth, Caller, outsiderOf } from "../auth/Auth.ts";
import type { SecretOf } from "../auth/Auth.ts";
import { MCP_PATH, OWN_PATH } from "../auth/ProgramSignIns.ts";
import { Site } from "../site/Site.ts";
import { OPEN_ROUTES, OUTSIDE_ROUTES } from "../site/openRoutes.ts";

const OPEN_BODY = ByteSize.kibibytes(64);
/** Of a program with limits, which sends nothing but text. */
const OUTSIDE_BODY = ByteSize.mebibytes(1);

const SCHEMES: ReadonlyMap<string, SecretOf> = new Map([
  ["bearer", "Token"],
  [APP_SCHEME.toLowerCase(), "App"],
]);
/** Nothing for other schemes: a proxy may ask for a password of its own. */
const authorizationOf = (
  headers: Headers.Headers,
): { readonly from: SecretOf; readonly secret: string } | undefined => {
  const [, scheme = "", secret = ""] = /^(\S+)\s*(.*)$/.exec(headers["authorization"] ?? "") ?? [];
  const from = SCHEMES.get(scheme.toLowerCase());
  return from && { from, secret };
};
/**
 * Whether a page asks. A browser says of each request that changes something where it comes from. It does so for a
 * WebSocket too, but there apps say it as well, and no page can give one a header.
 */
const isOfPage = ({ origin, upgrade }: Headers.Headers): boolean => origin !== undefined && upgrade === undefined;

/** Of an access that a person has turned off. */
class AccessOff extends Schema.TaggedError<AccessOff>()("AccessOff", { access: Schema.String }) {}
/**
 * Not 401, by which a program would sign in anew, nor 403, which some take for the same. Whoever hears this keeps its
 * sign-in, and may try again later.
 */
const isOffNow = ({ access }: AccessOff) => HttpServerResponse.text(isOffText(access), { status: 503 });

/** By the route's pattern: an address may have a key in it, as those of webhooks do. */
const logged = (status: number) =>
  Effect.flatMap(HttpRouter.RouteContext, ({ route: { method, path } }) => {
    if (OPEN_ROUTES.get(`${method} ${path}`) === "everybody") {
      return Effect.void;
    }
    const said = { method, route: path, status };
    return status >= 500
      ? Effect.logWarning("A request was not answered right", said)
      : Effect.logDebug("A request was answered", said);
  });

/**
 * Stands before every route it is provided to. It goes by the route that was found and not by the address asked for, so
 * the two cannot be read differently.
 */
export const guard = HttpRouter.middleware<{ provides: Caller }>()(
  Effect.gen(function* () {
    const auth = yield* Auth;
    const site = yield* Site;
    return (handler) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const { route } = yield* HttpRouter.RouteContext;
        const { headers } = request;
        const name = `${route.method} ${route.path}`;
        const open = OPEN_ROUTES.get(name);
        if (open === "everybody") {
          // What looks after a server asks every few seconds, and nobody has to know which files a page has.
          return yield* Effect.provideService(handler, Caller, { identity: undefined }).pipe(
            Effect.withTracerEnabled(false),
          );
        }
        const origin = site.originOf(headers);
        if (origin === undefined || (open !== "anywhere" && !site.isOwn(headers))) {
          return HttpServerResponse.empty({ status: 403 });
        }

        // It counts alone, also beside a cookie: a script or an app should learn that what it has is over.
        const given = authorizationOf(headers);
        if (isOfPage(headers) && (open === "apps" || given?.from === "App")) {
          return HttpServerResponse.empty({ status: 403 });
        }
        const secret = given?.secret ?? request.cookies[site.cookie.name];
        const found =
          secret === undefined
            ? undefined
            : yield* auth.identify(given?.from ?? "Browser", secret, site.visitorOf(request));
        const off = found?._tag === "Token" && found.isOff ? new AccessOff({ access: found.name }) : undefined;
        const identity = off === undefined ? found : undefined;
        const answer = Effect.provideService(handler, Caller, { identity }).pipe(
          Effect.annotateLogs(identity === undefined ? {} : { session: identity.id }),
        );
        if (open !== undefined) {
          return yield* Effect.provideService(answer, HttpServerRequest.MaxBodySize, OPEN_BODY);
        }
        if (off !== undefined) {
          return yield* off;
        }
        // One that a program got by OAuth is good at one address, and nowhere else. That is Loft's for programs, whether they
        // come over TLS of its own or not, as it is where the person has agreed.
        const at = [origin, site.calledAt(headers)?.origin];
        const path = route.path.startsWith(`${OWN_PATH}/`) ? OWN_PATH : route.path;
        const isElsewhere =
          identity?._tag === "Token" &&
          identity.resource !== null &&
          !at.some((one) => identity.resource === `${one}${path}`);
        if (identity === undefined || isElsewhere) {
          const how =
            route.path === MCP_PATH
              ? `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource${MCP_PATH}"`
              : "Bearer";
          return HttpServerResponse.empty({ status: 401, headers: { "www-authenticate": how } });
        }
        if (outsiderOf(identity) !== undefined && !OUTSIDE_ROUTES.has(name)) {
          return HttpServerResponse.empty({ status: 403 });
        }
        // A token that leaked must not make itself another one.
        if (identity._tag === "Token" && route.path.startsWith("/api/auth/")) {
          return HttpServerResponse.empty({ status: 403 });
        }
        // These end sessions, also the one they are asked with, and answer at once.
        if (route.path.startsWith("/api/auth/")) {
          return yield* answer;
        }
        const limited =
          outsiderOf(identity) === undefined
            ? answer
            : Effect.provideService(answer, HttpServerRequest.MaxBodySize, OUTSIDE_BODY);
        const ended = auth.ended(identity);
        const response = yield* Effect.raceFirst(
          limited,
          Effect.flatMap(ended, (why) =>
            why === "Off" && identity._tag === "Token"
              ? Effect.fail(new AccessOff({ access: identity.name }))
              : Effect.succeed(HttpServerResponse.empty({ status: 401 })),
          ),
        );
        const { body } = response;
        return body._tag === "Stream"
          ? HttpServerResponse.setBody(
              response,
              HttpBody.stream(Stream.interruptWhen(body.stream, ended), body.contentType, body.contentLength),
            )
          : response;
      }).pipe(
        Effect.tap(({ status }) => logged(status)),
        Effect.catchTag("AccessOff", (off) => Effect.succeed(isOffNow(off))),
      );
  }),
);
