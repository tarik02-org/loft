import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as NetAddress from "effect/net/NetAddress";

import { isOwnName, readAddress } from "../Port.ts";

/** One rule of a session's routing, as Aperture has them. The first that fits a connection decides. */
export interface Rule {
  readonly match: string;
  readonly via: string;
  readonly to?: string | undefined;
  readonly tls?: boolean | undefined;
}

/** A proxy, with its login in the address, or a tunnel with its token beside that. */
export interface Upstream {
  readonly url: string;
  readonly auth?: string | undefined;
}

/** What a session goes by, as far as Loft changes it. */
export interface Routing {
  readonly rules: ReadonlyArray<Rule>;
  readonly upstreams?: Readonly<Record<string, Upstream>> | undefined;
}

export interface Led {
  readonly address: string;
  /** The name of the environment. */
  readonly environment: string;
  readonly port: number;
}

/** Through the tunnel. */
const LOCAL = "local";
/** All that a page can mean its own machine by. What of it is open is decided at the tunnel's other end. */
const OWN: ReadonlyArray<Rule> = ["localhost", "*.localhost", "127.0.0.0/8", "::1"].map((match) => ({
  match,
  via: LOCAL,
}));

/** The name by which the tunnel's other end is asked for an environment. */
export const nameAt = (environment: string): string => `${environment}.localhost`;

const rulesFor = ({ address, environment, port }: Led): ReadonlyArray<Rule> => {
  const parts = readAddress(address);
  if (parts === undefined) {
    return [];
  }
  const { scheme, name } = parts;
  const to = `${nameAt(environment)}:${port}`;
  // A port by itself is one of HTTP, as those of dev servers mostly are.
  const isPlain = scheme === "http" || (scheme === undefined && parts.port !== undefined);
  return [
    ...(isPlain ? [] : [{ match: `${name}:${parts.port ?? 443}`, via: LOCAL, to, tls: true }]),
    ...(scheme === "https" ? [] : [{ match: `${name}:${parts.port ?? 80}`, via: LOCAL, to }]),
  ];
};

/** Before the names of upstreams that are Loft's. */
const UPSTREAM = "loft-";
export const upstreamOf = (id: string): string => `${UPSTREAM}${id}`;
/**
 * Sends a site out another way: through the tunnel, or an upstream. That it is not TLS which Aperture answers goes without
 * saying, so whoever else writes a rule does not say it: by that ours are known.
 */
export const outBy = (site: string, upstream?: string): Rule => ({ match: site, via: upstream ?? LOCAL, tls: false });
const isWayOut = ({ via, to, tls }: Rule): boolean =>
  tls === false && to === undefined && (via === LOCAL || via.startsWith(UPSTREAM));

/** Whether it is about ports of environments. */
const isLed = ({ match, via, to }: Rule): boolean =>
  via === LOCAL &&
  (/\.localhost:[0-9]+$/.test(to ?? "") || (to === undefined && OWN.some((own) => own.match === match)));

const kept = ({ rules, upstreams = {} }: Routing) => ({
  rules: rules.filter((rule) => !isLed(rule) && !isWayOut(rule)),
  upstreams: Object.entries(upstreams).filter(([name]) => !name.startsWith(UPSTREAM)),
});
const routing = (rules: ReadonlyArray<Rule>, upstreams: ReadonlyArray<readonly [string, Upstream]>): Routing => ({
  rules,
  ...(upstreams.length === 0 ? {} : { upstreams: Object.fromEntries(upstreams) }),
});

/**
 * What a session is to have: ours first, and a name by itself before all that is below another. What stands for a port
 * goes there, whatever way the rest goes out. What somebody else has said stays, behind that.
 */
export const withOurs = (before: Routing, led: ReadonlyArray<Led>, out: Routing): Routing => {
  const { rules, upstreams } = kept(before);
  return routing(
    [
      ...led
        .flatMap(rulesFor)
        .toSorted((one, two) => Number(one.match.startsWith("*")) - Number(two.match.startsWith("*"))),
      ...OWN,
      ...out.rules,
      ...rules,
    ],
    [...upstreams, ...Object.entries(out.upstreams ?? {})],
  );
};

export const withoutOurs = (before: Routing): Routing => {
  const { rules, upstreams } = kept(before);
  return routing(rules, upstreams);
};

/** Where a page comes to by an address. `Elsewhere`: somebody else has set another way, or nobody knows. */
type Way =
  | { readonly _tag: "Site" }
  | { readonly _tag: "Elsewhere" }
  /** An address of an environment's own, such as `localhost`, or with `to` one that stands for a port. */
  | { readonly _tag: "Port"; readonly to: string | undefined };

const addressOf = (host: string) => Result.getSuccess(NetAddress.ipFromString(host));
/** Also one that cannot be read, such as with a zone: nothing but an address has a colon. */
const isAddress = (host: string): boolean => host.includes(":") || Option.isSome(addressOf(host));
/** Whether a page means the machine by it that it runs on itself. */
export const isHere = (host: string): boolean =>
  isOwnName(host) ||
  Option.exists(addressOf(host), (address) => NetAddress.isLoopback(NetAddress.toCanonical(address)));

/** Whether a rule is about a connection, as Aperture has it. Of networks it is not worked out: then perhaps. */
const isAbout = ({ match, tls = false }: Rule, host: string, port: number): boolean | "perhaps" => {
  const text = match.trim().toLowerCase();
  const [, inBrackets, itsPort] = /^\[(.+)\](?::([0-9]+))?$/.exec(text) ?? /^([^:]+):([0-9]+)$/.exec(text) ?? [];
  const name = (inBrackets ?? text).replace(/\.+$/, "");
  // What is not TLS is not answered as TLS.
  const only = itsPort === undefined ? (tls ? 443 : undefined) : Number(itsPort);
  if (only !== undefined && only !== port) {
    return false;
  }
  if (name === "*") {
    return !isHere(host);
  }
  if (name.startsWith("*.")) {
    return !isAddress(host) && host.endsWith(name.slice(1));
  }
  if (name === host || (name === "127.0.0.0/8" && isAddress(host) && host.startsWith("127."))) {
    return true;
  }
  // An address can be written in several ways.
  return isAddress(host) && (name.includes("/") || name.includes(":")) ? "perhaps" : false;
};

/**
 * What rules make of an address: the first that fits decides. A page over HTTPS is the site's own whatever way it
 * takes, as the browser looks at its certificate, unless Aperture answers in the site's place. One over HTTP is that only
 * from Aperture's own server: where a name leads in the network of an environment or a proxy, nobody knows here.
 */
export const wayOf = (rules: ReadonlyArray<Rule>, { protocol, hostname, port }: URL): Way => {
  if (protocol !== "https:" && protocol !== "http:") {
    return { _tag: "Elsewhere" };
  }
  const isTls = protocol === "https:";
  const host = hostname.replace(/^\[(.*)\]$/, "$1").replace(/\.+$/, "");
  const number = port === "" ? (isTls ? 443 : 80) : Number(port);
  for (const rule of rules) {
    const isIt = isAbout(rule, host, number);
    if (isIt === true && isLed(rule)) {
      return { _tag: "Port", to: rule.to };
    }
    const isSite = !isHere(host) && (isTls ? rule.tls !== true : rule.via === "direct" && rule.to === undefined);
    if (isIt !== false && !isSite) {
      return { _tag: "Elsewhere" };
    }
    if (isIt === true) {
      return { _tag: "Site" };
    }
  }
  return { _tag: isHere(host) ? "Elsewhere" : "Site" };
};
