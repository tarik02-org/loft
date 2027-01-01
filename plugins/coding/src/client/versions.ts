import { usePreference } from "@loft/plugin/client/view";
import * as Schema from "effect/Schema";
import { useEffect, useState } from "react";

import type { CommitRange, ItemRef, Pull } from "../contract/Forge.ts";
import { itemKey } from "../contract/Forge.ts";
import { useComparison } from "./codingQueries.ts";

interface Selection {
  readonly label: string;
  readonly range: CommitRange;
}

export function useVersions(ref: ItemRef, shown: boolean) {
  const [selected, choose] = useState<Selection>();
  const comparison = useComparison(ref, selected?.range, shown);
  return { selected, choose, comparison };
}

export type Versions = ReturnType<typeof useVersions>;

/** Freeze the starting point for this visit. A background refresh isn't a look. */
export function usePreviousHead({ ref, commit }: Pull, isRead: boolean) {
  const [last, remember] = usePreference(`coding/head/${itemKey(ref.accountId, ref)}`, Schema.String, "");
  const [visit, setVisit] = useState({ commit, previous: last });
  if (visit.commit !== commit) {
    setVisit({ commit, previous: last });
  }

  useEffect(() => {
    if (isRead) {
      remember(commit);
    }
  }, [commit, isRead, remember]);

  const { previous } = visit;
  return previous === "" || previous === commit ? undefined : previous;
}
