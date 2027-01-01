import { usePreference } from "@loft/plugin/client/view";
import * as Schema from "effect/Schema";
import { useCallback, useMemo, useState } from "react";

import type { Branch } from "#/projects/threadList.ts";
import { useBringThreads } from "#/queries/broughtThreads.ts";

/** So many more of what is settled at a time. */
export const SETTLED_PAGE = 15;

const NONE: ReadonlyArray<Branch> = [];

/** Lazily brings missing lead threads for a visible slice of settled branches. Mount only while expanded. */
export function useBringSettledThreads(branches: ReadonlyArray<Branch>): void {
  const leadIds = useMemo(
    () =>
      branches.flatMap((branch) =>
        branch.threads.length === 0 && branch.older?.leadsTo !== null && branch.older?.leadsTo !== undefined
          ? [branch.older.leadsTo]
          : [],
      ),
    [branches],
  );
  useBringThreads(leadIds);
}

/**
 * Paginates a settled branch list without subscribing to the thread list while collapsed.
 */
export function useSettledPage(settled: ReadonlyArray<Branch>, isOpen: boolean) {
  const [most, setMost] = useState(SETTLED_PAGE);
  const reset = useCallback(() => {
    setMost(SETTLED_PAGE);
  }, []);

  const shown = useMemo(() => (isOpen ? settled.slice(0, most) : NONE), [isOpen, settled, most]);
  const remaining = isOpen ? Math.max(0, settled.length - shown.length) : 0;
  const loadMore = useMemo(
    () =>
      remaining > 0
        ? () => {
            setMost((current) => current + SETTLED_PAGE);
          }
        : undefined,
    [remaining],
  );

  return { shown, remaining, loadMore, reset };
}

/** What nobody has to look at now is behind two rows. Of what is settled, only the first are there at first. */
export function useOutOfTheWay(settled: ReadonlyArray<Branch>) {
  const [settledOpen, setSettledOpen] = usePreference("sidebar/settled", Schema.Boolean, false);
  const [snoozedOpen, setSnoozedOpen] = usePreference("sidebar/snoozed", Schema.Boolean, false);
  const { shown: shownSettled, remaining, loadMore: showMore, reset } = useSettledPage(settled, settledOpen);

  return {
    settledOpen,
    snoozedOpen,
    toggleSettled: () => {
      setSettledOpen(!settledOpen);
      reset();
    },
    toggleSnoozed: () => {
      setSnoozedOpen(!snoozedOpen);
    },
    shownSettled,
    remaining,
    /** Nothing once all are there. */
    showMore,
  };
}
