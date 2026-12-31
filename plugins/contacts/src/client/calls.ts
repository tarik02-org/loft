import { callLabel, callVerbs, textIn } from "@loft/plugin/client/Calls";
import type { CallLooks } from "@loft/plugin/client/Calls";
import * as Excerpt from "@loft/utils/Excerpt";

/** What an agent did with contacts, in words. */
export const CALLS: CallLooks = {
  icon: "book",
  kind: "knowledge",
  together: (count) => (count === 1 ? "Looked someone up" : `Looked up people ${count} times`),
  labels: {
    contacts__find: callLabel(
      { running: "Looking up", done: "Looked up", failed: "Didn't look up", stopped: "Didn't look up" },
      (call) => Excerpt.line(textIn(call, "words") ?? "someone"),
    ),
    contacts__propose: callLabel(callVerbs("Proposing", "Proposed", "Didn't propose", "proposing"), (call) =>
      textIn(call, "note") === undefined ? "that two people are one" : "a note about someone",
    ),
  },
};
