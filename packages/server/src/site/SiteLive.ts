import { isAddress, isPublicAddress } from "@loft/domain/networks";
import { isThisComputer, overTls } from "@loft/domain/ownTls";
import { isPublicOrigin } from "@loft/mcp/guardedFetch";
import * as Config from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Headers from "effect/http/Headers";
import { OWN_TLS, Site } from "./Site.ts";
import { webDirectory } from "./webDirectory.ts";

/** Vite's, which serves the app in development. A browser has passkeys for `localhost`, but not for an IP address. */
const DEV_HOME = "http://localhost:4401";

/** Names that lead nowhere from outside. */
const PRIVATE_NAME = /^[^.]+$|\.(?:localhost|local|lan|internal|home\.arpa|test)$/;

const looksPublic = (host: string): boolean => (isAddress(host) ? isPublicAddress(host) : !PRIVATE_NAME.test(host));

const Origin = Schema.String.check(
  Schema.makeFilter(
    (text: string) => /^https?:\/\//.test(text) && URL.canParse(text) && new URL(text).origin === text,
    {
      message: "LOFT_ORIGIN must be only a scheme and a host, such as https://loft.example.com",
    },
  ),
);

export const makeSite = (options: {
  readonly origin: string | undefined;
  readonly port: number;
  /** Whether the server has the app's files itself. */
  readonly servesApp?: boolean;
}) => {
  const configured = options.origin === undefined ? undefined : new URL(options.origin);
  const secure = configured?.protocol === "https:";
  /**
   * Whether a portal has passed it on, which says `localhost` to what is behind it and our address beside that. No page can
   * do so: it adds no such header to a request for another site, and one whose own name leads here has that as the host.
   */
  const isPassedOn = (headers: Headers.Headers) =>
    configured !== undefined &&
    headers["x-forwarded-host"] === configured.host &&
    isThisComputer(URL.parse(`http://${headers["host"] ?? ""}`)?.hostname ?? "");
  const calledAt: Site["Service"]["calledAt"] = (headers) => {
    const host = isPassedOn(headers) ? configured?.host : headers["host"];
    // The proxy ends TLS, so the scheme is the configured one, not what any header says.
    const address = `${configured?.protocol ?? "http:"}//${host ?? ""}`;
    if (!URL.canParse(address)) {
      return undefined;
    }
    const { origin, hostname } = new URL(address);
    return (configured === undefined ? isThisComputer(hostname) : origin === configured.origin)
      ? { origin, pin: headers[OWN_TLS] ?? null }
      : undefined;
  };
  const originOf = (headers: Headers.Headers): string | undefined => {
    const called = calledAt(headers);
    return called === undefined || called.pin === null ? called?.origin : overTls(called.origin);
  };
  const publicHome = configured !== undefined && secure && looksPublic(configured.hostname) ? configured.origin : null;

  const home = options.origin ?? (options.servesApp === true ? `http://localhost:${options.port}` : DEV_HOME);
  const isReached = publicHome === null ? Effect.succeed(false) : isPublicOrigin(publicHome);

  const isOwn: Site["Service"]["isOwn"] = (headers) => {
    const origin = originOf(headers);
    const page = headers["origin"];
    if (origin === undefined || page === undefined || page === origin) {
      return origin !== undefined;
    }
    // The same origin, not any local one: a page of another program on this machine could open shells otherwise. A portal
    // writes the one of a WebSocket anew, and only if it was that of the portal.
    return headers["upgrade"] !== undefined && isPassedOn(headers) && page === `http://${headers["host"] ?? ""}`;
  };

  const besides = (host: string) => {
    const port = configured === undefined ? String(options.port) : configured.port;
    return `${configured?.protocol ?? "http:"}//${host}${port === "" ? "" : `:${port}`}`;
  };

  const visitorOf: Site["Service"]["visitorOf"] = ({ headers, remoteAddress }) => {
    // A proxy adds the address it sees to the end, and whoever sends the request can write what is before it.
    const forwarded = configured === undefined ? undefined : headers["x-forwarded-for"]?.split(",").at(-1)?.trim();
    const address = forwarded === undefined || forwarded === "" ? Option.getOrElse(remoteAddress, () => "") : forwarded;
    return {
      address: address.replace(/^::ffff:/, "").slice(0, 100),
      userAgent: (headers["user-agent"] ?? "").slice(0, 500),
    };
  };

  // Ports of one host share cookies, so the name tells apart servers on this machine: by the port that browsers use, as
  // two servers behind one address are one for them.
  const cookie = {
    name: secure ? "__Host-loft" : `loft-${configured === undefined ? options.port : configured.port || 80}`,
    secure,
  };

  return Site.of({ home, publicHome, isReached, originOf, calledAt, isOwn, besides, visitorOf, cookie });
};

export const SiteLive = Layer.effect(
  Site,
  Effect.gen(function* () {
    const origin = yield* Config.option(Config.schema(Origin, "LOFT_ORIGIN"));
    const { isReached: isReachedNow, ...site } = makeSite({
      origin: Option.getOrUndefined(origin),
      port: yield* serverPort,
      servesApp: Option.isSome(yield* webDirectory),
    });
    const isReached = yield* Effect.cachedWithTTL(isReachedNow, Duration.hours(1));
    const { home, publicHome, originOf, calledAt, isOwn, besides, visitorOf, cookie } = site;

    return Site.of({ home, publicHome, isReached, originOf, calledAt, isOwn, besides, visitorOf, cookie });
  }),
);

export const serverPort = Config.Int("LOFT_PORT").pipe(Config.withDefault(4400));
