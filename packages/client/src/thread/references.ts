import { labelOf } from "@loft/domain/Citation";
import type { Mention } from "@loft/domain/Mention";
import { fragmentId, parseFragmentId } from "@loft/domain/Reference";
import type { Fragment, Reference } from "@loft/domain/Reference";
import * as PercentCode from "@loft/utils/PercentCode";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Option from "effect/Option";

// Links to exact places in threads, and what is said of them.

/** What a message says of a place: how the words begin, unless a secret is among them. */
export const mentionOf = (reference: Reference): Mention => ({
  kind: "message",
  id: fragmentId(reference),
  label: labelOf(reference.words),
});

/** An address of the app that shows the place: `…/threads/<id>?at=42/text/12-40`. */
export function linkTo(fragment: Fragment, origin: string): string {
  const [threadId = "", ...place] = fragmentId(fragment).split("/");
  return UrlPath.make`${UrlPath.raw(origin)}/threads/${threadId}?at=${UrlPath.segments(place.join("/"))}`;
}

/** The place in the address of a thread, as `linkTo` writes it. */
export const placeIn = (threadId: string, at: string): Fragment | undefined => parseFragmentId(`${threadId}/${at}`);

const LINK = /^https?:\/\/[^\s/]+\/threads\/(?<threadId>[\w-]+)\?at=(?<at>[^\s&#]+)$/;

/** The place that a text is a link to, if that is all it is. A server may have several names, so any is taken. */
export function fragmentIn(text: string): Fragment | undefined {
  const { threadId = "", at = "" } = LINK.exec(text.trim())?.groups ?? {};
  const place = Option.getOrUndefined(PercentCode.decode(at));
  return place === undefined ? undefined : placeIn(threadId, place);
}
