import type { TabLabel } from "@loft/plugin/web/Tab";

/** What stands over a tab on a phone, and below that what it is of. */
export const HeadTitle = ({ title, head }: Pick<TabLabel, "title" | "head">) => (
  <div className="min-w-0 flex-1">
    <h1 className="truncate text-base leading-5 font-semibold">{head?.title ?? title}</h1>
    {head !== undefined && <p className="truncate text-xs text-muted-foreground">{head.below}</p>}
  </div>
);
