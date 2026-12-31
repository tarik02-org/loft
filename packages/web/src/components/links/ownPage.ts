/** The parts of the app that have an address. Others at the same host, such as files, are of the server. */
const PAGES = /^\/(?:$|(?:threads|projects)\/[^/]|(?:projects|environments)\/?$)/;

/** The path within the app that an address leads to, if it is one of this Loft. */
export function ownPath(address: string, origin: string): string | undefined {
  const url = URL.parse(address);
  return url !== null && url.origin === origin && PAGES.test(url.pathname)
    ? `${url.pathname}${url.search}${url.hash}`
    : undefined;
}

/** The thread that such a path is of. */
export const threadOfPath = (path: string): string | undefined => /^\/threads\/([\w-]+)/.exec(path)?.[1];
