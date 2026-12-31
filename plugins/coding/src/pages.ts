import * as Schema from "effect/Schema";

/**
 * How the pages of pull requests or issues are called on a kind of host. It is data and no function, so that the server
 * and the app read addresses in the same way, and only the host's own plugin knows them.
 */
export const ItemPages = Schema.Struct({
  kind: Schema.Literals(["pull", "issue"]),
  /**
   * A regular expression for the path, with groups for `repository` and `number`. One for `changes` is there if the page
   * is that of the changes. It has to end where the number does, or pages of something else would be taken.
   */
  path: Schema.String,
});
export type ItemPages = typeof ItemPages.Type;

/**
 * A regular expression for the path of a commit's page, with groups for `repository` and `commit`, and one for the
 * number of the `pull` request if the page is in one. The host's pages of items may know such an address too.
 */
export const CommitPage = Schema.String;

interface PageCommit {
  readonly repository: string;
  readonly commit: string;
  readonly pull: number | undefined;
}

interface PageItem {
  readonly repository: string;
  readonly kind: "pull" | "issue";
  readonly number: number;
  /** Whether it leads to the changes. */
  readonly isOfChanges: boolean;
}

/** What a page's address has after that of the host; nothing if it is of another host. */
export function pathOn(address: string, page: string): string | undefined {
  const [host, url] = [new URL(address), URL.parse(page)];
  const under = host.pathname.replace(/\/$/, "");
  return url !== null && url.host === host.host && url.pathname.startsWith(`${under}/`)
    ? url.pathname.slice(under.length)
    : undefined;
}

/** What the page at a path of a host is of. */
export function itemOn(pages: ReadonlyArray<ItemPages>, path: string): PageItem | undefined {
  for (const { kind, path: pattern } of pages) {
    const { repository, number, changes } = new RegExp(pattern).exec(path)?.groups ?? {};
    if (repository !== undefined && number !== undefined) {
      return { repository, kind, number: Number(number), isOfChanges: changes !== undefined };
    }
  }
  return undefined;
}

/** The commit that the page at a path of a host is of. */
export function commitOn(pages: ReadonlyArray<string>, path: string): PageCommit | undefined {
  for (const pattern of pages) {
    const { repository, commit, pull } = new RegExp(pattern).exec(path)?.groups ?? {};
    if (repository !== undefined && commit !== undefined) {
      return { repository, commit, pull: pull === undefined ? undefined : Number(pull) };
    }
  }
  return undefined;
}

interface Place<Kind> {
  readonly kind: Kind;
  readonly address: string;
}

function onHosts<Kind, Found>(
  page: string,
  hosts: ReadonlyArray<Place<Kind>>,
  find: (kind: Kind, path: string) => Found | undefined,
): (Found & { readonly address: string }) | undefined {
  for (const { kind, address } of hosts) {
    const path = pathOn(address, page);
    const found = path === undefined ? undefined : find(kind, path);
    if (found !== undefined) {
      return { ...found, address };
    }
  }
  return undefined;
}

/** What a page is of, on one of the hosts that there are accounts on; `pagesOf` has nothing for a kind that is away. */
export const itemAt = <Kind>(
  page: string,
  hosts: ReadonlyArray<Place<Kind>>,
  pagesOf: (kind: Kind) => ReadonlyArray<ItemPages> | undefined,
): (PageItem & { readonly address: string }) | undefined =>
  onHosts(page, hosts, (kind, path) => itemOn(pagesOf(kind) ?? [], path));

/** The same for commits. */
export const commitAt = <Kind>(
  page: string,
  hosts: ReadonlyArray<Place<Kind>>,
  pagesOf: (kind: Kind) => ReadonlyArray<string> | undefined,
): (PageCommit & { readonly address: string }) | undefined =>
  onHosts(page, hosts, (kind, path) => commitOn(pagesOf(kind) ?? [], path));
