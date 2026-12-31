import { CredentialRef } from "@loft/domain/Credential";
import type { EnvironmentId } from "@loft/domain/Environment";
import { nameIn, slugOf } from "@loft/domain/limits";
import { ProjectId } from "@loft/domain/Project";
import { ZoneId } from "@loft/domain/Zone";
import { Zones } from "@loft/domain/Zones";
import * as Schema from "effect/Schema";

import { BrowserId } from "./Browser.ts";
import { readAddress } from "./Port.ts";

// Through what the pages of a browser go out: Aperture's own server, unless somebody says otherwise.

/** The way that needs nothing: from Aperture's own server. */
export const ITSELF = "aperture";

/** What Loft and this plugin have. Any other kind is of the plugin with that ID. */
export const OWN_KINDS = ["environment", "proxy"] as const;
export const ProxyId = Schema.String.pipe(Schema.brand("ProxyId"));
export type ProxyId = typeof ProxyId.Type;

/** `environment/<id>`, `proxy/<id>` or `<plugin>/<row>`: settings and browsers know one by that, so it goes on under another name. */
export const WayId = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]*\/\S+$/)).pipe(Schema.brand("WayId"));
export type WayId = typeof WayId.Type;
export const isWayId = Schema.is(WayId);
export const wayOfEnvironment = (id: EnvironmentId): WayId => WayId.make(`environment/${id}`);
export const wayOfProxy = (id: ProxyId): WayId => WayId.make(`proxy/${id}`);

/** The kind and what it is of that kind. */
export const partsOfWay = (way: WayId): { readonly kind: string; readonly row: string } => {
  const at = way.indexOf("/");
  return { kind: way.slice(0, at), row: way.slice(at + 1) };
};

/** One that browsers of a place may go out through. */
export const Way = Schema.Struct({
  id: WayId,
  kind: Schema.String,
  /** What several of the kind are called: `SSH hosts`. */
  kindName: Schema.String,
  name: Schema.String,
  /** Why nothing gets through now, as a sentence, as far as that is known. */
  whyNot: Schema.NullOr(Schema.String),
});
export type Way = typeof Way.Type;
/** What agents and permissions call it: `environment/nimbus`. */
export const nameOfWay = ({ kind, name }: Pick<Way, "kind" | "name">): string => `${kind}/${name}`;

/** All sites. */
export const EVERYWHERE = "*";
/** `wiki.example.com`, `*.example.com` for all that is below a name, or `*`. */
const Site = Schema.String.check(
  Schema.makeFilter((text: string) => text === EVERYWHERE || siteIn(text) === text, {
    message: "This is no name of a site",
  }),
);
const NUMBERS = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?!$)|$)){4}$/;
/** The one way to write a site; nothing if it is none. */
export function siteIn(text: string): string | undefined {
  if (NUMBERS.test(text)) {
    return text;
  }
  const { scheme, name, port } = readAddress(text) ?? {};
  return scheme === undefined && port === undefined ? name : undefined;
}

/** Whether a site, as somebody has said it, is meant by a host. */
export const isAbout = (site: string, host: string): boolean =>
  site === EVERYWHERE || (site.startsWith("*.") ? host.endsWith(site.slice(1)) : site === host);
/** The one that says more goes first, as the first that fits decides. */
export const byPrecision = (one: { readonly site: string }, other: { readonly site: string }): number =>
  Number(one.site.startsWith("*")) - Number(other.site.startsWith("*")) || other.site.length - one.site.length;

/** What somebody has said of a browser. */
export const SaidWay = Schema.Struct({
  site: Schema.String,
  way: WayId,
  /** What it is called, as far as it is still there. */
  name: Schema.String,
});
export type SaidWay = typeof SaidWay.Type;

export const Go = Schema.Struct({
  browserId: BrowserId,
  site: Site,
  /** Nothing takes back what was said of the site. */
  way: Schema.NullOr(WayId),
});
export type Go = typeof Go.Type;

/** What stands between a page and where it wants to go. */
export const Blocked = Schema.Struct({
  browserId: BrowserId,
  host: Schema.String,
  port: Schema.Int,
  /** As a sentence; nothing once the page gets there again. */
  why: Schema.NullOr(Schema.String),
});
export type Blocked = typeof Blocked.Type;

const PROXY_NAME = slugOf(40);
/** Without a login in it: that is in the keychain. */
const PROXY = /^(socks5|https?):\/\/(\[[0-9a-f:.]+\]|[a-z0-9_.-]+)(?::([0-9]{1,5}))?\/?$/;

/** A tunnel that Aperture dials: SOCKS5 in the streams of yamux, over a WebSocket at a path. */
const TUNNEL = /^(wss?)(\+yamux\+socks5:\/\/)(\[[0-9a-f:.]+\]|[a-z0-9_.-]+)(?::([0-9]{1,5}))?(\/[^\s#]*)?$/i;
/** Whether it lets only those in who have a token, and not a login. */
export const isTunnel = (address: string): boolean => TUNNEL.test(address.trim());

const portIn = (port: string | undefined, usual: number): number | undefined => {
  const number = port === undefined ? usual : Number(port);
  return number < 1 || number > 65_535 ? undefined : number;
};

/** The one way to write the address of a proxy; nothing if it is none. */
export function proxyAddress(text: string): string | undefined {
  const [, socket = "", inside = "", hub = "", at, path = "/"] = TUNNEL.exec(text.trim()) ?? [];
  if (hub !== "") {
    const number = portIn(at, socket.toLowerCase() === "wss" ? 443 : 80);
    // Only a path has large letters that mean something.
    return number === undefined ? undefined : `${`${socket}${inside}${hub}`.toLowerCase()}:${number}${path}`;
  }
  const [, scheme, host, port] = PROXY.exec(text.trim().toLowerCase()) ?? [];
  const number = portIn(port, scheme === "socks5" ? 1080 : scheme === "https" ? 443 : 80);
  return host === undefined || number === undefined ? undefined : `${scheme}://${host}:${number}`;
}

/** For where an address is none. */
export const HOW_TO_WRITE_IT =
  "Enter an address like socks5://proxy.example.com:1080. It can also start with http:// or https://, or with ws+yamux+socks5:// or wss+yamux+socks5:// and have a path. Enter its login or token in the field below";

const said = {
  name: nameIn(PROXY_NAME),
  address: Schema.String.check(
    Schema.makeFilter((text: string) => proxyAddress(text) !== undefined, {
      message: HOW_TO_WRITE_IT,
    }),
  ),
  /** A login, for one that lets only some in. A tunnel has a token, and is never without. */
  credential: Schema.NullOr(CredentialRef),
  /** Whose browsers may go out through it. */
  zones: Zones,
};
export const PROXY_NAMES = PROXY_NAME;
export const Proxy = Schema.Struct({ id: ProxyId, ...said });
export type Proxy = typeof Proxy.Type;
export const SaveProxy = Schema.Struct({ id: Schema.NullOr(ProxyId), ...said });
export type SaveProxy = typeof SaveProxy.Type;
export const TryProxy = Schema.Struct({ address: said.address, credential: said.credential, zones: said.zones });
export type TryProxy = typeof TryProxy.Type;

/** Where a way is chosen: a project, a zone, or everywhere, which has only those of all zones. */
export const WayPlace = Schema.Union([
  Schema.TaggedStruct("Project", { id: ProjectId }),
  Schema.TaggedStruct("Zone", { id: ZoneId }),
  Schema.TaggedStruct("Everywhere", {}),
]);
export type WayPlace = typeof WayPlace.Type;
