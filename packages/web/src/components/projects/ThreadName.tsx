import { useIsChanging } from "@loft/client/finding/changing";
import type { ThreadId } from "@loft/domain/Thread";
import { cn } from "@loft/ui/utils";
import type { ReactNode } from "react";

interface ThreadNameProps {
  /** The thread that the row speaks for; none for a project of several, or without any. */
  readonly of: ThreadId | undefined;
  readonly className?: string;
  readonly children: ReactNode;
}

/** What a row is called. It breathes while a new name is made, in the room that it has. */
export function ThreadName({ of, className, children }: ThreadNameProps) {
  const isChanging = useIsChanging(of);
  return (
    <span
      aria-busy={isChanging || undefined}
      className={cn(className, isChanging && "animate-pulse motion-reduce:animate-none motion-reduce:opacity-60")}
    >
      {children}
    </span>
  );
}
