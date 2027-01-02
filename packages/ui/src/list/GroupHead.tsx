import type { ReactNode } from "react";

interface GroupHeadProps {
  /** How many it has, also where only some of them are shown. */
  readonly count?: number | undefined;
  readonly children: ReactNode;
}

/** Over those of a long list that belong together. */
export const GroupHead = ({ count, children }: GroupHeadProps) => (
  <h2 className="flex min-w-0 gap-1.5 px-2 pt-3.5 pb-1 text-sm font-medium text-faint-foreground">
    {children}
    {count !== undefined && <span className="font-normal tabular-nums">{count}</span>}
  </h2>
);
