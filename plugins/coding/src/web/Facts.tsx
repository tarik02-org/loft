import type { ReactNode } from "react";

/** What there is to know of it: a column beside the rest where there is room for one, and a line above it else. */
export const Facts = ({ children }: { readonly children: ReactNode }) => (
  <section
    aria-label="Details"
    data-anchor="about"
    className="flex min-w-0 px-4 pt-3 text-xs @min-[44rem]/item:col-start-2 @min-[44rem]/item:row-span-2 @min-[44rem]/item:row-start-1 @min-[44rem]/item:block @min-[44rem]/item:border-s @min-[44rem]/item:border-border/60 @min-[44rem]/item:p-0"
  >
    {/* As high as the tab, whose size `ItemScroll` tells: more than that scrolls by itself. */}
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1.5 @min-[44rem]/item:sticky @min-[44rem]/item:top-0 @min-[44rem]/item:max-h-[100cqh] @min-[44rem]/item:flex-col @min-[44rem]/item:flex-nowrap @min-[44rem]/item:items-stretch @min-[44rem]/item:gap-y-4 @min-[44rem]/item:overflow-y-auto @min-[44rem]/item:px-3 @min-[44rem]/item:py-4">
      {children}
    </div>
  </section>
);

interface FactProps {
  readonly label: string;
  /** Beside the label, where that is to be seen. */
  readonly action?: ReactNode;
  readonly children: ReactNode;
}

export const Fact = ({ label, action, children }: FactProps) => (
  <div role="group" aria-label={label} className="flex min-w-0 items-center gap-1.5 @min-[44rem]/item:block">
    <div className="contents text-muted-foreground @min-[44rem]/item:mb-1.5 @min-[44rem]/item:flex @min-[44rem]/item:min-h-5 @min-[44rem]/item:items-center @min-[44rem]/item:justify-between">
      <span className="hidden @min-[44rem]/item:inline">{label}</span>
      {action}
    </div>
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">{children}</div>
  </div>
);
