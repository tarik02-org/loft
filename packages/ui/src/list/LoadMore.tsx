import { useState } from "react";

import { Button } from "#/base/button.tsx";

interface LoadMoreProps {
  readonly remaining: number;
  /** What there is more of, where a page has several of these. */
  readonly of?: string | undefined;
  readonly onMore: () => void;
}

/** Below the first of many. Nothing where they are all. */
export const LoadMore = ({ remaining, of, onMore }: LoadMoreProps) =>
  remaining > 0 && (
    <Button
      size="sm"
      variant="ghost-muted"
      className="w-full"
      aria-label={of === undefined ? undefined : `Load more (${remaining} remaining), ${of}`}
      onClick={onMore}
    >
      Load more ({remaining} remaining)
    </Button>
  );

interface Shown {
  /** What was looked for then. */
  readonly of: string;
  readonly counts: ReadonlyMap<string, number>;
}
/** Until the app is closed: whoever comes back the same day goes on where they were, and another day begins anew. */
const keptShown = new Map<string, Shown>();

interface MostShownOptions {
  /** What is looked for: another search begins with the first few again. */
  readonly of: string;
  readonly first: number;
  /** So many more at each press. */
  readonly step: number;
}

/** How many of a list `LoadMore` has brought, by its groups. Who leaves the page finds as many there again. */
export function useMostShown(list: string, { of, first, step }: MostShownOptions) {
  const [kept, setKept] = useState(() => keptShown.get(list));
  const counts = kept?.of === of ? kept.counts : undefined;
  const most = (group: string) => counts?.get(group) ?? first;
  return {
    most,
    more: (group: string) => {
      const next = { of, counts: new Map(counts).set(group, most(group) + step) };
      keptShown.set(list, next);
      setKept(next);
    },
  };
}
