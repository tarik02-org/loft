import { callVerbs, textIn } from "@loft/plugin/client/Calls";
import type { CallLooks } from "@loft/plugin/client/Calls";
import * as Excerpt from "@loft/utils/Excerpt";

const REPORTED = callVerbs("Reporting", "Reported", "Didn't report", "reporting");

/** What an agent did with problems, in words. */
export const CALLS: CallLooks = {
  icon: "messages",
  kind: "loft",
  together: (count) => (count === 1 ? "Reported a problem of Loft" : `Reported problems of Loft ${count} times`),
  labels: {
    report_problem: ({ call, status }) => {
      const title = textIn(call, "title");
      return title === undefined
        ? textIn(call, "report") === undefined
          ? undefined
          : `${REPORTED[status]} more about a problem of Loft`
        : `${REPORTED[status]} a problem of Loft: ${Excerpt.line(title)}`;
    },
  },
};
