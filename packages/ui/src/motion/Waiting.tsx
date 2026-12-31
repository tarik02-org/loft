import type { ReactNode } from "react";

import { cn } from "#/base/utils.ts";

interface WaitingProps {
  /** What is waited for, such as "Connecting to nimbus…". Without it, it is said only to who cannot see the block. */
  readonly children?: ReactNode;
  /** For all of the window. Without it, it is in the middle of what it is in. */
  readonly isPage?: boolean;
  readonly className?: string;
}

/** Says what a panel or a dialog waits for, beside a block that walks along the letter of the icon. */
export const Waiting = ({ children, isPage = false, className }: WaitingProps) => (
  <div
    role="status"
    aria-label={children === undefined ? "Loading" : undefined}
    className={cn(
      "wait flex items-center justify-center gap-3 text-sm text-muted-foreground",
      isPage && "h-svh bg-background",
      className,
    )}
  >
    <span aria-hidden className="walker" />
    {children !== undefined && <span className="min-w-0 wrap-anywhere">{children}</span>}
  </div>
);
