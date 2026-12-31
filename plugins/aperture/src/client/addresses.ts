import { tabOf } from "@loft/plugin/client/Tab";
import type { TabAddress } from "@loft/plugin/client/Tab";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { BrowserId, OfSession, WebAddress } from "../Browser.ts";
import type { BrowserTab, TabRef } from "../Browser.ts";
import { PLUGIN, mentionOf } from "../mention.ts";

const plugin = PLUGIN;
const isWebAddress = Schema.is(WebAddress);

/** A tab of a browser. Without its number it is the one that was watched last, and becomes that once it is known. */
export const OfBrowser = Schema.Struct({ id: BrowserId, tab: Schema.optionalKey(Schema.Int) });
export type OfBrowser = typeof OfBrowser.Type;
const BROWSER = "browser";

export const BROWSER_TAB = tabOf({
  plugin,
  name: BROWSER,
  params: OfBrowser,
  mention: ({ id, tab }) => mentionOf(id, tab),
  isOffered: true,
});
export const browserAt = ({ id, tab }: { readonly id: BrowserId; readonly tab?: number | undefined }): TabAddress =>
  BROWSER_TAB.at(tab === undefined ? { id } : { id, tab });

/** A tab that is on its way. */
export const OfOpening = Schema.Struct({
  /** Of the request, so that it opens only one. */
  key: Schema.String,
  browserId: Schema.NullOr(BrowserId),
  url: Schema.NullOr(WebAddress),
});
export type OfOpening = typeof OfOpening.Type;
export const OPENING_TAB = tabOf({ plugin, name: "opening", params: OfOpening, countsAs: BROWSER });

/** A new tab, in the browser that was used last if none is said. */
export const newTabAt = ({ url = null, browserId = null }: Partial<Omit<OfOpening, "key">> = {}): TabAddress =>
  OPENING_TAB.at({ key: crypto.randomUUID(), browserId, url });

interface Known {
  /** Whether the browser is of the project that the tab is in: no others can be told to open a page from there. */
  readonly isOwn: boolean;
  /** All that are known of it, also those that were closed. */
  readonly tabs: ReadonlyArray<BrowserTab>;
}
/** What to show for a closed tab: its page if that is open still, or else its address anew; nothing if neither can be. */
export function backTo({ id, tab }: OfBrowser, { isOwn, tabs }: Known): TabAddress | undefined {
  if (tab === undefined) {
    return browserAt({ id });
  }
  const page = tabs.find((one) => one.id === id && one.tab === tab);
  if (page?.isOpen === true) {
    return browserAt({ id, tab });
  }
  return isOwn && page !== undefined && isWebAddress(page.url) ? newTabAt({ browserId: id, url: page.url }) : undefined;
}

/** A session that somebody was led to, until its browser here is known. */
export const SESSION_TAB = tabOf({ plugin, name: "session", params: OfSession, countsAs: BROWSER });

/** The list of browsers. */
export const CHOOSE_TAB = tabOf({ plugin, name: "choose", params: Schema.Struct({}), countsAs: BROWSER });
export const chooseAt: TabAddress = CHOOSE_TAB.at({});

const decode = Schema.decodeUnknownOption(OfBrowser);
/** Which tab of a browser one of Loft's shows; nothing for all others. */
export function shownBy(address: TabAddress): OfBrowser | undefined {
  return address.plugin === plugin && address.tab === BROWSER
    ? Option.getOrUndefined(decode(address.params))
    : undefined;
}
export const isTabRef = (shown: OfBrowser | undefined): shown is TabRef => shown?.tab !== undefined;
