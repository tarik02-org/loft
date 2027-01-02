import { readSite, WebSite } from "@loft/domain/Site";
import type { Site } from "@loft/domain/Site";
import { parse } from "tldts";

/** How Bitwarden takes an address: `null` is as `domain`. */
const DOMAIN = 0;
export const HOST = 1;
const EXACT = 3;

interface Uri {
  readonly uri: string | null;
  readonly match?: number | null | undefined;
}

/**
 * The sites of a login for Loft. "Starts with" and patterns are none: `https://github.com` begins
 * `https://github.com.evil.example` too.
 */
export const sitesOf = (uris: ReadonlyArray<Uri>): ReadonlyArray<Site> => {
  const all = uris.flatMap(({ uri, match }): ReadonlyArray<WebSite> => {
    const site = uri === null ? undefined : readSite(uri);
    if (site === undefined) {
      return [];
    }
    if (site.startsWith("*.")) {
      // As Loft writes it. Bitwarden itself finds no page by it.
      return match === HOST ? [site] : [];
    }
    if (match === HOST || match === EXACT) {
      return [site];
    }
    if ((match ?? DOMAIN) !== DOMAIN) {
      return [];
    }
    const isPlain = !/^[a-z]+:\/\/|:\d+$/.test(site);
    // Below `github.io` everybody has their own, as below `co.uk`.
    const { domain, isIcann, isPrivate } = parse(site, { allowPrivateDomains: true });
    if (isIcann === true || isPrivate === true) {
      const whole = domain === null ? [] : [WebSite.make(domain), WebSite.make(`*.${domain}`)];
      return isPlain && whole.length > 0 ? whole : [site, ...whole];
    }
    // A name of one's own network. Without `https` or with a port there is nothing below it.
    const own = site.replace(/^www\./, "");
    const below = readSite(`*.${own}`);
    return !isPlain || below === undefined ? [site] : [WebSite.make(own), below];
  });
  return [...new Set(all)].map((address) => ({ _tag: "Web", address }));
};
