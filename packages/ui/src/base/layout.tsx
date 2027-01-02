import type { ReactNode } from "react";

import { cn } from "#/base/utils.ts";

// What things are laid out and written with where one screen is for more than the web app. They take words of the design and
// no classes, so that another app can have them by the same names.

const TONES = { muted: "text-muted-foreground", error: "text-error-foreground" } as const;

interface TextProps {
  readonly tone: keyof typeof TONES;
  readonly children: ReactNode;
}

/** Words, which go on below also within a long one. */
export const Text = ({ tone, children }: TextProps) => (
  <span className={cn("wrap-anywhere", TONES[tone])}>{children}</span>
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
