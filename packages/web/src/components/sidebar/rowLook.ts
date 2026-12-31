import type { CSSProperties } from "react";

// What the rows of the sidebar have in common.

export const ROW =
  "flex min-h-(--row-height) items-center gap-2 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-sm text-sidebar-muted-foreground outline-none hover:bg-sidebar-row-hover active:bg-sidebar-row-active hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-[status=active]:bg-sidebar-row-active data-[status=active]:text-sidebar-foreground";

/** Deeper ones are not moved in further: there would be no room for their names. */
const DEEPEST_SHOWN = 6;
export const indented = (level: number): CSSProperties => ({
  paddingInlineStart: `calc(var(--sidebar-row-content-inset) + ${Math.min(level, DEEPEST_SHOWN) - 1} * var(--spacing) * 3)`,
});

/** One that leads to a page of the app. */
export const NAV_ROW =
  "flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-sm text-sidebar-foreground outline-none hover:bg-sidebar-row-hover active:bg-sidebar-row-active focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-[status=active]:bg-sidebar-row-active";
export const LABEL = "min-w-0 flex-1 truncate text-start";
