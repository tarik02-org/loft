import * as UrlPath from "@loft/utils/UrlPath";
import * as Schema from "effect/Schema";

import { WebAddress } from "../Browser.ts";

/** Where a new tab goes for what somebody typed. */
interface Destination {
  readonly url: string;
  /** What opening it does, in words. */
  readonly title: string;
}

const isWebAddress: (text: string) => boolean = Schema.is(WebAddress);
const HOST = /^(?:[a-z0-9-]+\.)+(?:[a-z]{2,}|xn--[a-z0-9-]+)(?::\d+)?(?:[/?#]\S*)?$/i;
/** Those that have no certificate as a rule. */
const NEAR = /^(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|[a-z0-9-]+(?=:\d))(?::\d+)?(?:[/?#]\S*)?$/i;

/**
 * An address as it is, and anything else as a search, as browsers have it. Of other schemes than HTTP's nothing is
 * opened: they reach into the browser's own machine, or run what was pasted.
 */
export function destinationOf(typed: string): Destination | undefined {
  const text = typed.trim();
  if (text === "") {
    return undefined;
  }
  const address = isWebAddress(text)
    ? text
    : NEAR.test(text)
      ? `http://${text}`
      : HOST.test(text)
        ? `https://${text}`
        : undefined;
  return address === undefined
    ? { url: UrlPath.make`https://www.google.com/search?q=${text}`, title: `Search the web for “${text}”` }
    : { url: address, title: `Open ${address.replace(/^https?:\/\//i, "").replace(/\/$/, "")}` };
}
