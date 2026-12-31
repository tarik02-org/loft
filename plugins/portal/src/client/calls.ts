import { callLabel, callVerbs, textIn } from "@loft/plugin/client/Calls";
import type { CallLooks } from "@loft/plugin/client/Calls";

/** What an agent did with portals, in words. */
export const CALLS: CallLooks = {
  icon: "plug",
  kind: "service",
  together: (count) => (count === 1 ? "Used a portal" : `Used portals ${count} times`),
  labels: {
    portal__open: callLabel(
      callVerbs("Opening the portal", "Opened the portal", "Didn't open the portal", "opening the portal"),
      (call) => textIn(call, "name"),
    ),
    portal__close: callLabel(
      callVerbs("Closing the portal", "Closed the portal", "Didn't close the portal", "closing the portal"),
      (call) => textIn(call, "portal"),
    ),
    portal__list: () => "Looked at its portals",
  },
};
