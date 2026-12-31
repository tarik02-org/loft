import * as Schema from "effect/Schema";

import { EnvironmentId } from "./EnvironmentId.ts";
import { wholeIn } from "./limits.ts";
import { isThisMachine } from "./networks.ts";

// Where a login is good. A password goes to no other page, whoever asks for it, so nothing is guessed here: `github.com`
// is that host over HTTPS at its usual port, and nothing below it or beside it.

const HTTPS = "https:";
const BELOW = "*.";
/** One's own machine, which is another one for each browser, and in Loft that of an environment. */
const isOwnMachine = (host: string): boolean => isThisMachine(host) || host === "0.0.0.0";

/** An address by its parts. */
interface Web {
  readonly protocol: string;
  /** With the port, if that is not the usual one. */
  readonly host: string;
  /** Whether what is below the host is meant, and not the host itself. */
  readonly isBelow: boolean;
}

/** A host, with its port if it has one, and whatever comes after it. A user's name before it is refused. */
const ADDRESS = /^(?:(https?):\/\/)?(\*\.)?((?:\[[\da-f:.]+\]|[^\s:/?#\\@*[\]]+)(?::\d{1,5})?)(?:[/?#]\S*)?$/i;

const partsOf = (text: string): Web | undefined => {
  const [, scheme = "https", below, rest = ""] = ADDRESS.exec(text) ?? [];
  // It writes names as browsers do: small, and those with other letters as `xn--…`.
  const url = URL.parse(`${scheme.toLowerCase()}://${rest}/`);
  if (url === null || url.hostname === "" || url.hostname.endsWith(".")) {
    return undefined;
  }
  const isBelow = below !== undefined;
  const isNumber = url.hostname.startsWith("[") || /^[\d.]+$/.test(url.hostname);
  // All of `*.com` is nobody's.
  return isBelow && (isNumber || !url.hostname.includes("."))
    ? undefined
    : { protocol: url.protocol, host: url.host, isBelow };
};

const written = ({ protocol, host, isBelow }: Web): string =>
  `${protocol === HTTPS ? "" : `${protocol}//`}${isBelow ? BELOW : ""}${host}`;

/** Why a person's text is no address of a site; nothing if it is one. */
export function siteProblem(text: string): string | undefined {
  const parts = partsOf(text.trim());
  if (parts === undefined) {
    return "This is no address of a site. Write it as `example.com`, or `*.example.com` for all that is below it";
  }
  return isOwnMachine(parts.host.replace(/:\d+$/, ""))
    ? "This is another machine in each browser. Choose the environment and its port instead"
    : undefined;
}

/** `github.com`, `*.example.com`, `registry.example.com:8443`, `http://nas.home`: the one way to write each. */
export const WebSite = Schema.String.check(
  Schema.isMaxLength(300),
  Schema.makeFilter((text) => {
    const parts = partsOf(text);
    return parts !== undefined && written(parts) === text && siteProblem(text) === undefined;
  }),
).pipe(Schema.brand("WebSite"));
export type WebSite = typeof WebSite.Type;

/** What a person has entered or pasted, such as the whole address of a page; nothing if it is none. */
export const readSite = (text: string): WebSite | undefined => {
  const parts = siteProblem(text) === undefined ? partsOf(text.trim()) : undefined;
  return parts === undefined ? undefined : WebSite.make(written(parts));
};

export const Site = Schema.Union([
  Schema.TaggedStruct("Web", { address: WebSite }),
  /** What a port of an environment serves, by whichever name a browser has it. */
  Schema.TaggedStruct("Port", {
    environmentId: EnvironmentId,
    port: wholeIn({ min: 1, max: 65_535 }),
  }),
]);
export type Site = typeof Site.Type;

/**
 * Where a page is. Its address alone does not say it: in the browsers of a project any name may stand for a port of an
 * environment, and then it is not the site of that name.
 */
export type PagePlace =
  | { readonly _tag: "Web"; readonly url: string }
  | { readonly _tag: "Port"; readonly environmentId: EnvironmentId; readonly port: number };

/** Whether a page is one of a site. */
export function isAtSite(site: Site, page: PagePlace): boolean {
  if (site._tag === "Port" || page._tag === "Port") {
    return (
      site._tag === "Port" &&
      page._tag === "Port" &&
      site.environmentId === page.environmentId &&
      site.port === page.port
    );
  }
  const [wanted, url] = [partsOf(site.address), URL.parse(page.url)];
  if (wanted === undefined || url === null || url.protocol !== wanted.protocol) {
    return false;
  }
  return wanted.isBelow ? url.host.endsWith(`.${wanted.host}`) : url.host === wanted.host;
}

export const isForPage = (sites: ReadonlyArray<Site>, page: PagePlace): boolean =>
  sites.some((site) => isAtSite(site, page));

const MOST_SITES = 50;
export const Sites = Schema.Array(Site).check(Schema.isMaxLength(MOST_SITES));
