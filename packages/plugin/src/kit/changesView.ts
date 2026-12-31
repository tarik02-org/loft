import { Anchor } from "@loft/ui/anchor";
import { useMemo } from "react";

import { useChangesPlace } from "../client/changesView.ts";
import { useViewRef, useViewSet } from "../client/view.tsx";

/** A line above changes, which says something of them. */
export const CHANGES_LINE = "shrink-0 border-b border-border/70 bg-muted/40 px-3 py-1.5";

/** What is folded and scrolled to in changes, for `ChangesView` and `ChangedTree`. */
export function useChangesView() {
  const { names, set } = useViewSet("tree/folded");
  const kept = useViewRef("tree/scroll", Anchor);
  const treeView = useMemo(() => ({ folded: names, onFold: set, kept }), [names, set, kept]);
  return { ...useChangesPlace(), treeView };
}
