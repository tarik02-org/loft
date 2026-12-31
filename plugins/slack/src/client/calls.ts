import { callLabel, callVerbs, textIn } from "@loft/plugin/client/Calls";
import type { CallLooks } from "@loft/plugin/client/Calls";
import * as Excerpt from "@loft/utils/Excerpt";

const LOOK = { running: "Reading", done: "Read", failed: "Read", stopped: "Read" };

/** A channel by its name. A link says nothing to people, and what it leads to is in the answer. */
const placeIn = (text: string | undefined): string => (text?.startsWith("#") === true ? text : "a thread");

/** What an agent did in Slack as the person, in words. */
export const CALLS: CallLooks = {
  icon: "messages",
  kind: "online",
  kinds: {
    slack__send: "chat",
  },
  together: (count) => (count === 1 ? "Was in Slack" : `Was in Slack ${count} times`),
  labels: {
    slack__search: callLabel(
      callVerbs("Searching", "Searched", "Didn't search", "searching"),
      (call) => `Slack for: ${Excerpt.line(textIn(call, "query") ?? "")}`,
    ),
    slack__find: callLabel(LOOK, () => "channels and people in Slack"),
    slack__read: callLabel(LOOK, (call) => `${placeIn(textIn(call, "at"))} in Slack`),
    // Not the words: the person may have sent others.
    slack__send: callLabel(
      callVerbs("Asking to send", "Sent", "Didn't send", "asking to send"),
      () => "a message as you in Slack",
    ),
  },
};
