import { wayBackIn } from "@loft/domain/wayBack";

import type { Server } from "./address.ts";

export const LINK_SCHEME = "loft";

/** A place in the app of some server. What a link says is nobody's word but that of who wrote it. */
export interface Link {
  /** With the port, where it is not the usual one. The scheme is not told: the person has said it as they connected. */
  readonly host: string;
  /** Made anew from what was understood, so that nothing else of the link gets to the app. */
  readonly path: string;
  /** Whether a browser hands back a sign-in by it, which the page of the app finishes at this path. */
  readonly isSignIn?: true;
}

const STARTS = new RegExp(`^${LINK_SCHEME}://`, "i");
/** More than any place needs. */
const LONGEST = 4096;

const PLACE = /^\/(?<kind>threads|projects)\/(?<id>[\w-]{1,64})\/?$/;
/** What may be said beside each: a message in a thread, a file of a project. */
const DETAILS = { threads: "at", projects: "file" } as const;

/** As the server writes it for a browser that has not begun the sign-in: `otherBrowser.ts`. */
const SIGN_IN = /^\/sign-in\/(?<kind>service|mcp)$/;

function pathOf({ pathname, searchParams }: URL): string | undefined {
  if (pathname === "/") {
    return "/";
  }
  const { kind, id } = PLACE.exec(pathname)?.groups ?? {};
  if (kind !== "threads" && kind !== "projects") {
    return undefined;
  }
  const detail = searchParams.get(DETAILS[kind]);
  const search = detail === null ? "" : `?${new URLSearchParams({ [DETAILS[kind]]: detail }).toString()}`;
  return `/${kind}/${id}${search}`;
}

/** What a link leads to; nothing if it is none, or leads to what only a person may go to, such as the settings. */
export function readLink(text: string): Link | undefined {
  if (text.length > LONGEST || !STARTS.test(text)) {
    return undefined;
  }
  // As the address in a browser, which is what is after the scheme.
  const url = URL.parse(text.replace(STARTS, "https://"));
  if (url === null || url.username !== "" || url.password !== "") {
    return undefined;
  }
  const { kind } = SIGN_IN.exec(url.pathname)?.groups ?? {};
  if (kind === "service" || kind === "mcp") {
    const back = wayBackIn(kind, url.href);
    return back === undefined ? undefined : { host: url.host, path: back, isSignIn: true };
  }
  const path = pathOf(url);
  return path === undefined ? undefined : { host: url.host, path };
}

/** The link that the shell was started with. Windows and Linux give it as an argument. */
export const linkAmong = (args: ReadonlyArray<string>): string | undefined => args.find((one) => STARTS.test(one));

export const writeLink = ({ host, path }: Link): string => `${LINK_SCHEME}://${host}${path}`;

/** The server that a link means, among those that the person has connected to. */
export const serverOf = ({ host }: Link, servers: ReadonlyArray<Server>): Server | undefined =>
  servers.find((server) => URL.parse(server)?.host === host);
