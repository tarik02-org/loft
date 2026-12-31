import { callLabel, callVerbs, textIn } from "@loft/plugin/client/Calls";
import type { CallLooks } from "@loft/plugin/client/Calls";

/** What an agent did with crafts, in words. */
export const CALLS: CallLooks = {
  icon: "eye",
  kind: "craft",
  together: (count) => (count === 1 ? "Showed a craft" : `Showed crafts ${count} times`),
  labels: {
    crafts__show: callLabel(callVerbs("Showing", "Showed", "Didn't show", "showing"), (call) => textIn(call, "title")),
  },
};
