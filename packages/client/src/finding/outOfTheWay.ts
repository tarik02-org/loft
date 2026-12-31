import type { Branch } from "#/projects/threadList.ts";
import { usePreference } from "@loft/plugin/client/view";
import * as Schema from "effect/Schema";
import { useState } from "react";

/** So many more of what is settled at a time. */
const PAGE = 15;

/** What nobody has to look at now is behind two rows. Of what is settled, only the first are there at first. */
export function useOutOfTheWay(settled: ReadonlyArray<Branch>) {
  const [settledOpen, setSettledOpen] = usePreference("sidebar/settled", Schema.Boolean, false);
  const [snoozedOpen, setSnoozedOpen] = usePreference("sidebar/snoozed", Schema.Boolean, false);
  const [most, setMost] = useState(PAGE);
  return {
    settledOpen,
    snoozedOpen,
    toggleSettled: () => {
      setSettledOpen(!settledOpen);
      setMost(PAGE);
    },
    toggleSnoozed: () => {
      setSnoozedOpen(!snoozedOpen);
    },
    shownSettled: settled.slice(0, most),
    /** Nothing once all are there. */
    showMore:
      settled.length > most
        ? () => {
            setMost(most + PAGE);
          }
        : undefined,
  };
}
