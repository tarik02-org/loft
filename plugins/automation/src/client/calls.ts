import { callLabel, callVerbs, textIn } from "@loft/plugin/client/Calls";
import type { CallLabel, CallLooks } from "@loft/plugin/client/Calls";
import * as Excerpt from "@loft/utils/Excerpt";

const always =
  (text: string): CallLabel =>
  () =>
    text;

/** What an agent did with its schedule, in words. */
export const CALLS: CallLooks = {
  icon: "wrench",
  kind: "wait",
  together: (count) => (count === 1 ? "Used its schedule" : `Used its schedule ${count} times`),
  labels: {
    schedule: callLabel(
      callVerbs("Asking to schedule", "Scheduled", "Didn't schedule", "asking to schedule"),
      (call) => {
        const title = textIn(call, "title");
        return title === undefined ? undefined : `“${Excerpt.line(title)}”`;
      },
    ),
    list_schedules: always("Looked at what is scheduled"),
    end_schedule: always("Removed a schedule"),
  },
};
