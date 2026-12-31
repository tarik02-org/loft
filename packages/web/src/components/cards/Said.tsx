import { later } from "@loft/ui/later";
import { cn } from "@loft/ui/utils";
import { MessagesSquareIcon } from "lucide-react";
import { Suspense } from "react";

/** It reads Markdown, which nothing else of the sidebar does. */
const RunningText = later(() => import("@loft/ui/RunningText").then((part) => part.RunningText));

interface SaidProps {
  readonly text: string;
  /** Some of it is for a chat, which has the same sign in the thread. */
  readonly isSentOut?: boolean;
  /** After how many lines it ends. */
  readonly className: string;
}

/** What an agent said or does, in a few lines. */
export function Said({ text, isSentOut = false, className }: SaidProps) {
  const sign = isSentOut && (
    <MessagesSquareIcon aria-label="To a chat" className="me-1 inline size-3 align-[-0.125em] text-icon-muted" />
  );
  return (
    <Suspense
      fallback={
        <p className={cn("wrap-anywhere", className)}>
          {sign}
          {text}
        </p>
      }
    >
      <RunningText text={text} before={sign} className={className} />
    </Suspense>
  );
}
