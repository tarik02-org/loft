import type { ReactNode } from "react";

import { cn } from "#/base/utils.ts";

// What things are laid out and written with where one screen is for more than the web app. They take words of the design and
// no classes, so that another app can have them by the same names.

const GAPS = { 1: "gap-1", 2: "gap-2" } as const;

interface RowProps {
  /** Steps of distance. */
  readonly gap?: keyof typeof GAPS;
  /** Goes on below where there is no room. */
  readonly wraps?: boolean;
  /** It may come while somebody does something else, and is read out then. */
  readonly isNews?: boolean;
  readonly children: ReactNode;
}

/** Side by side, each in the middle of the line. */
export const Row = ({ gap = 2, wraps = false, isNews = false, children }: RowProps) => (
  <div
    role={isNews ? "status" : undefined}
    className={cn("flex min-w-0 items-center", GAPS[gap], wraps && "flex-wrap")}
  >
    {children}
  </div>
);

const TONES = { muted: "text-muted-foreground", error: "text-error-foreground" } as const;
const TEXT_SIZES = { xs: "text-xs" } as const;

interface TextProps {
  readonly tone: keyof typeof TONES;
  /** Without it, that of the text around it. */
  readonly size?: keyof typeof TEXT_SIZES;
  readonly children: ReactNode;
}

/** Words, which go on below also within a long one. */
export const Text = ({ tone, size, children }: TextProps) => (
  <span className={cn("wrap-anywhere", TONES[tone], size !== undefined && TEXT_SIZES[size])}>{children}</span>
);

interface TabLineProps {
  readonly isError?: boolean;
  /** What a person can do about it. */
  readonly action?: ReactNode;
  readonly children: string;
}

/** Said at the lower end of a tab, of what is above it. */
export const TabLine = ({ isError = false, action, children }: TabLineProps) => (
  <div role="status" className="flex shrink-0 items-center gap-2 border-t border-border/60 px-3 py-1.5 text-xs">
    <Text tone={isError ? "error" : "muted"}>{children}</Text>
    {action}
  </div>
);
