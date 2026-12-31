import type { EnvironmentUnavailable } from "@loft/domain/Environment";
import { EnvironmentId } from "@loft/domain/Environment";
import type { CraftId } from "@loft/plugin-crafts/contract/CraftId";
import { Environments } from "@loft/plugin/server/Environments";
import { Hosts } from "@loft/plugin/server/Hosts";
import { PortClosed } from "@loft/plugin/server/PortConnection";
import * as JsonText from "@loft/utils/JsonText";
import * as UrlPath from "@loft/utils/UrlPath";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Sink from "effect/Sink";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { ENTER, PLUGIN } from "../topics.ts";
import { makePassing } from "./NodePassing.ts";
import { Crafts } from "./Crafts.ts";
import { HEADERS, isForPage, leadTo, pageInstead } from "./pages.ts";
import { DOOR, Portals } from "./Portals.ts";
import type { StoredPortal } from "./PortalStore.ts";

/** For a portal that nobody has given an end. */
const FOR_LONG = Duration.days(365);

/** What a browser shows that was let in, for this host alone. */
const cookieOf = (origin: string, { until }: Pick<StoredPortal, "until">) => {
  const secure = origin.startsWith("https:");
  return {
    name: secure ? "__Host-loft-portal" : "loft-portal",
    options: {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure,
      ...(until === null ? { maxAge: FOR_LONG } : { expires: DateTime.toDateUtc(DateTime.makeUnsafe(until)) }),
    } as const,
  };
};

const whyAway = ({ reason }: EnvironmentUnavailable): string =>
  reason === "Asleep" || reason === "Waking"
    ? "The environment behind this page is asleep"
    : "The environment behind this page can't be reached right now";

/** Answers requests for the host of a portal: lets in who may see it, and passes on what they ask. */
export const makeAnswering = Effect.gen(function* () {
  const portals = yield* Portals;
  const environments = yield* Environments;
  const crafts = yield* Crafts;
  const { home, originOf } = yield* Hosts;
  const pass = yield* makePassing((environmentId, port) =>
    environments.get(EnvironmentId.make(environmentId)).pipe(
      Effect.catchTag("NotFound", () => Effect.fail(new PortClosed({ port }))),
      Effect.flatMap((environment) =>
        Effect.map(environments.connect(environment, port), ({ input, output }) => {
          const touch = environments.touch(environment);
          return {
            input: Sink.mapInputEffect(input, (bytes: Uint8Array) => Effect.as(touch, bytes)),
            output: Stream.tap(output, () => touch),
          };
        }),
      ),
    ),
  );

  /** All that there is of a craft is one page. */
  const craftOf = Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest, id: CraftId) {
    const { method, url } = request;
    if (!["GET", "HEAD"].includes(method) || request.headers["upgrade"] !== undefined || !/^\/(?:\?|$)/.test(url)) {
      return pageInstead(request, 404, "Page not found");
    }
    const pages = yield* crafts.now;
    const page = pages && (yield* pages.page(id));
    return page === undefined
      ? pageInstead(request, 503, "This page can't be shown right now")
      : HttpServerResponse.text(page.html, {
          contentType: "text/html; charset=utf-8",
          headers: { ...HEADERS, "content-security-policy": page.policy, "x-content-type-options": "nosniff" },
        });
  });

  return Effect.fn("Portal.answer")(function* (host: string, label: string) {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const portal = yield* portals.at(label);
    if (portal === undefined) {
      return pageInstead(request, 404, "There's no open portal at this address");
    }
    const origin = originOf(host);
    const cookie = cookieOf(origin, portal);
    if (portal.audience !== "everybody") {
      if (request.url.startsWith(DOOR)) {
        const [given = "", search] = request.url.slice(DOOR.length).split("?");
        const wanted = URL.parse(new URLSearchParams(search).get("to") ?? "/", origin);
        const to = wanted?.origin === origin ? `${wanted.pathname}${wanted.search}` : "/";
        const secret = yield* portals.admit(portal, given);
        return secret === undefined
          ? pageInstead(
              request,
              403,
              "This link no longer works",
              portal.audience === "me" ? '<a href="/">Open the page</a>' : "",
            )
          : yield* Effect.orDie(HttpServerResponse.setCookie(leadTo(to), cookie.name, secret, cookie.options));
      }
      const shown = request.cookies[cookie.name];
      if (shown === undefined || !(yield* portals.knows(portal, shown))) {
        if (!isForPage(request)) {
          return pageInstead(request, 401, "");
        }
        const of = JsonText.of({ label, path: request.url });
        return portal.audience === "me"
          ? leadTo(UrlPath.make`${UrlPath.raw(home)}/tabs/${PLUGIN}/${ENTER}?of=${of}`)
          : pageInstead(request, 403, "You need this page's link to open it");
      }
    }
    const { target } = portal;
    if (target._tag === "Craft") {
      return yield* craftOf(request, target.craftId);
    }
    const { environmentId, port } = target;
    return yield* pass({ environmentId, port, origin, cookie: cookie.name }).pipe(
      Effect.raceFirst(Effect.as(portals.over(portal), HttpServerResponse.empty({ status: 503 }))),
      Effect.catchTags({
        PortClosed: () => Effect.succeed(pageInstead(request, 502, `Nothing is running on port ${port}`)),
        PortLost: () => Effect.succeed(pageInstead(request, 502, "The connection to this page was lost")),
        EnvironmentUnavailable: (error) => Effect.succeed(pageInstead(request, 503, whyAway(error))),
      }),
    );
  });
});
