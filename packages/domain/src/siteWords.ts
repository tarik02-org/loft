import type { KeyUse } from "./KeyUse.ts";
import type { EnvironmentId } from "./EnvironmentId.ts";
import { readSite } from "./Site.ts";
import type { PagePlace, Site } from "./Site.ts";

interface NamedEnvironment {
  readonly id: EnvironmentId;
  readonly name: string;
}

/** A site as people read it: `github.com`, `port 5173 of nimbus`. */
export const siteName = (site: Site, environments: ReadonlyArray<NamedEnvironment>): string => {
  if (site._tag === "Port") {
    const { name = "an environment that is gone" } = environments.find(({ id }) => id === site.environmentId) ?? {};
    return `port ${site.port} of ${name}`;
  }
  return site.address.startsWith("*.") ? `all below ${site.address.slice(2)}` : site.address;
};

/** What rules and the person are asked about a login that is filled in on a page; nothing if that has no address. */
export function fillingAt(
  page: PagePlace,
  environments: ReadonlyArray<NamedEnvironment>,
): Extract<KeyUse, { readonly _tag: "Filling" }> | undefined {
  if (page._tag === "Port") {
    return { _tag: "Filling", at: `port/${page.environmentId}:${page.port}`, site: siteName(page, environments) };
  }
  const address = readSite(page.url);
  return address === undefined ? undefined : { _tag: "Filling", at: address, site: address };
}
