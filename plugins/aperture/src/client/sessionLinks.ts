import * as UrlPath from "@loft/utils/UrlPath";

import type { OfSession, Server } from "../Browser.ts";

// Links to sessions, as Aperture writes them: in its console, and at the node that runs one.

const SESSION = /^\/(?:-|n\/[^/]+)\/sessions\/(?<id>(?!new-)[\w-]+)\/?$/;
const TAB = /[?&]tab=(\d{1,9})(?:&|$)/;

type Known = Pick<Server, "id" | "address">;

/** The session that an address leads to, if it is one of these Apertures. Nothing else of it is kept: it may have a ticket. */
export function sessionAtAddress(address: string, servers: ReadonlyArray<Known>): OfSession | undefined {
  const url = URL.parse(address);
  for (const { id: serverId, address: at } of servers) {
    const base = URL.parse(at);
    if (url === null || base === null || url.origin !== base.origin) {
      continue;
    }
    const top = base.pathname.replace(/\/+$/, "");
    const found = url.pathname.startsWith(top) ? SESSION.exec(url.pathname.slice(top.length)) : null;
    const sessionId = found?.groups?.["id"];
    if (sessionId !== undefined) {
      const tab = TAB.exec(url.search)?.[1];
      return { serverId, sessionId, ...(tab === undefined ? {} : { tab: Number(tab) }) };
    }
  }
  return undefined;
}

/** Whether an address is at one of these Apertures, whatever it leads to there. */
export const isAtAperture = (address: string, servers: ReadonlyArray<Known>): boolean =>
  servers.some((server) => URL.parse(server.address)?.origin === URL.parse(address)?.origin);

/** The other way round, for a person's own browser. */
export const addressOfSession = ({ address }: Pick<Server, "address">, { sessionId, tab }: OfSession): string =>
  `${UrlPath.make`${UrlPath.raw(address)}/-/sessions/${sessionId}`}${tab === undefined ? "" : UrlPath.make`?tab=${tab}`}`;
