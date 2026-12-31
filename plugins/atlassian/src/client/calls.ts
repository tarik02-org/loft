import { callLabel, callVerbs, textIn } from "@loft/plugin/client/Calls";
import type { CallLooks } from "@loft/plugin/client/Calls";
import * as Excerpt from "@loft/utils/Excerpt";

/** What an agent did in Confluence, in words. */
export const CALLS: CallLooks = {
  icon: "book",
  kind: "online",
  kinds: {
    confluence__write: "service",
    confluence__comment: "comment",
  },
  together: (count) => (count === 1 ? "Used Confluence" : `Used Confluence ${count} times`),
  labels: {
    confluence__search: callLabel(callVerbs("Searching", "Searched", "Didn't search", "searching"), (call) => {
      const words = textIn(call, "text") ?? textIn(call, "query");
      return `Confluence${words === undefined ? "" : ` for: ${Excerpt.line(words)}`}`;
    }),
    // A page goes by its number, which says nothing to people.
    confluence__read: callLabel(callVerbs("Reading", "Read", "Didn't read", "reading"), () => "a page in Confluence"),
    confluence__write: callLabel(callVerbs("Writing", "Wrote", "Didn't write", "writing"), (call) => {
      const title = textIn(call, "title");
      return `${title === undefined ? "a page" : `“${Excerpt.line(title)}”`} in Confluence`;
    }),
    confluence__comment: callLabel(
      callVerbs("Commenting on", "Commented on", "Didn't comment on", "commenting on"),
      () => "a page in Confluence",
    ),
  },
};
