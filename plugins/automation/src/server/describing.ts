import * as Iso from "@loft/utils/Iso";
import * as Match from "effect/Match";

import type { Trigger } from "../Automation.ts";

/** When one runs, for agents. */
export const describeTrigger = (trigger: Trigger, looksAt: string | null = null): string =>
  Match.valueTags(trigger, {
    Once: ({ at }) => `once at ${Iso.of(at)}`,
    Every: ({ minutes }) => `every ${minutes === 1 ? "minute" : `${minutes} minutes`}`,
    Cron: ({ expression, timeZone }) => `at ${expression} in ${timeZone}`,
    Comes: ({ minutes }) =>
      `for each thing that comes into ${looksAt ?? "what is not known now"}, looked at every ${minutes === 1 ? "minute" : `${minutes} minutes`}`,
    Request: () => "for each HTTP request",
  });
