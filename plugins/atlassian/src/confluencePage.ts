import * as PercentCode from "@loft/utils/PercentCode";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Option from "effect/Option";

/** A page of Confluence Cloud, as its address says it. */
export interface PageAddress {
  /** Of the site, as accounts have it. */
  readonly site: string;
  readonly id: string;
  /** As it was called when the address was made. */
  readonly title: string | undefined;
}

const PATH = /^\/wiki\/(?:spaces\/[^/]+|pages)\/(?:pages\/)?(?:edit-v2\/)?(?<id>\d+)(?:\/(?<title>[^/]+))?\/?$/;
const OLD_PATH = "/wiki/pages/viewpage.action";

/** Nothing for an address of anything else, also not on the same site. */
export function pageAt(address: string): PageAddress | undefined {
  const url = URL.parse(address);
  if (url === null || url.protocol !== "https:") {
    return undefined;
  }
  const { origin: site, pathname, searchParams } = url;
  if (pathname === OLD_PATH) {
    const id = searchParams.get("pageId") ?? "";
    return /^\d+$/.test(id) ? { site, id, title: undefined } : undefined;
  }
  const { id, title } = PATH.exec(pathname)?.groups ?? {};
  return id === undefined
    ? undefined
    : {
        site,
        id,
        title: title === undefined ? undefined : Option.getOrUndefined(PercentCode.decode(title.replaceAll("+", " "))),
      };
}

/** Of a page, whatever it is called now. */
export const addressOfPage = ({ site, id }: Pick<PageAddress, "site" | "id">): string =>
  UrlPath.make`${UrlPath.raw(site)}${UrlPath.raw(OLD_PATH)}?pageId=${id}`;

/** A page as a message speaks of it: `loft:atlassian/page/acme.atlassian.net/123`. */
export const PAGE = "page";
export const idOfPage = ({ site, id }: Pick<PageAddress, "site" | "id">): string => `${new URL(site).host}/${id}`;
export function pageOfId(id: string): PageAddress | undefined {
  const [, host, page] = /^([^/]+)\/(\d+)$/.exec(id) ?? [];
  return host === undefined || page === undefined
    ? undefined
    : pageAt(addressOfPage({ site: `https://${host}`, id: page }));
}
