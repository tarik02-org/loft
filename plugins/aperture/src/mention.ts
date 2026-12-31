import type { PluginTarget } from "@loft/domain/Mention";
import { PluginId } from "@loft/domain/Plugin";

import { BrowserId, ServerId } from "./Browser.ts";
import type { OfSession } from "./Browser.ts";

export const PLUGIN = PluginId.make("aperture");
/** What messages speak of: a browser, `loft:aperture/browser/<id>`, or one of its tabs, `…/<id>/<tab>`. */
export const MENTIONED = "browser";

/** A session at an Aperture, which Loft may not have as a browser yet: `<server>/<session>`, or `…/<tab>`. */
export const SESSION = "session";

interface Mentioned {
  readonly id: BrowserId;
  readonly tab: number | undefined;
}

export const mentionOf = (id: BrowserId, tab?: number): Pick<PluginTarget, "kind" | "id"> => ({
  kind: MENTIONED,
  id: tab === undefined ? id : `${id}/${tab}`,
});

const tabIn = (written: string | undefined): number | undefined =>
  written !== undefined && /^\d{1,9}$/.test(written) ? Number(written) : undefined;

/** The other way round. Anybody may write a link, so it may be of nothing. */
export function browserOfMention(id: string): Mentioned {
  const [browser = "", tab] = id.split("/");
  return { id: BrowserId.make(browser), tab: tabIn(tab) };
}

export const idOfSession = ({ serverId, sessionId, tab }: OfSession): string =>
  [serverId, sessionId, ...(tab === undefined ? [] : [tab])].join("/");
export function sessionOfMention(id: string): OfSession | undefined {
  const [serverId = "", sessionId = "", written] = id.split("/");
  const tab = tabIn(written);
  return serverId === "" || sessionId === ""
    ? undefined
    : { serverId: ServerId.make(serverId), sessionId, ...(tab === undefined ? {} : { tab }) };
}
