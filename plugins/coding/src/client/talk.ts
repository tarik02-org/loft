import { usePreference } from "@loft/plugin/client/view";
import * as Plural from "@loft/utils/Plural";
import * as Schema from "effect/Schema";

import type { Entry } from "../contract/Forge.ts";
import { isOfBot, isSettled } from "./reviews.ts";

/** What somebody did who gave a review. */
export const REVIEWED = {
  approved: { label: "Approved", did: "approved" },
  changesRequested: { label: "Changes requested", did: "asked for changes" },
  dismissed: { label: "Review dismissed", did: "gave a review that was dismissed" },
  commented: { label: "Reviewed", did: "gave a review" },
} as const;

export const keyOf = (entry: Entry): string => (entry._tag === "Discussion" ? entry.id : entry.comment.id);

export const useIsNewestFirst = () => {
  const [isOldestFirst, setIsOldestFirst] = usePreference("coding/oldest-first", Schema.Boolean, false);
  return { isOn: !isOldestFirst, set: (isOn: boolean) => setIsOldestFirst(!isOn) };
};

/** What is folded together: it is over, or no person has said it. */
export const isAside = (entry: Entry) => isSettled(entry) || isOfBot(entry);

/** `3 resolved threads, 4 comments of bots`. */
export function namedAside(aside: ReadonlyArray<Entry>): string {
  const settled = aside.filter(isSettled);
  const threads = settled.filter((entry) => entry._tag === "Discussion").length;
  const [reviews, ofBots] = [settled.length - threads, aside.length - settled.length];
  return [
    ...(threads === 0 ? [] : [Plural.count(threads, "resolved thread")]),
    ...(reviews === 0 ? [] : [Plural.count(reviews, "dismissed review")]),
    ...(ofBots === 0 ? [] : [Plural.count(ofBots, "comment of a bot", "comments of bots")]),
  ].join(", ");
}
