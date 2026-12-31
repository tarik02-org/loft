import type * as Thread from "@loft/domain/Thread";

import { cn } from "#/base/utils.ts";

export function StateDot({ state }: { readonly state: Thread.ThreadState | "needs you" | "unread" | "not saved" }) {
  return (
    <span
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        {
          idle: "bg-foreground/20",
          running: "animate-status-pulse bg-primary",
          failed: "bg-destructive",
          "needs you": "bg-warning",
          unread: "bg-primary",
          "not saved": "bg-foreground/60",
        }[state],
      )}
    >
      <span className="sr-only">{state}</span>
    </span>
  );
}
