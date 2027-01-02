import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { Button } from "@loft/ui/button";
import { Tip } from "@loft/ui/Tip";
import { XIcon } from "lucide-react";
import type { ReactNode } from "react";

interface OpenedHeadProps {
  readonly mark: ReactNode;
  readonly name: string;
  /** Quiet, and cut before the name is. */
  readonly marks?: ReactNode;
  readonly actions: ReactNode;
}

/** Over one thing of a list in its dialog: always one row, which stays while the rest scrolls. */
export function OpenedHead({ mark, name, marks, actions }: OpenedHeadProps) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b ps-5 pe-2 text-sm closes-left:ps-2">
      <Tip says="Close (Esc)">
        <DialogPrimitive.Close
          aria-label="Close"
          className="order-last closes-left:order-first"
          render={<Button size="icon-sm" variant="ghost" />}
        >
          <XIcon />
        </DialogPrimitive.Close>
      </Tip>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span className="shrink-0 text-icon-muted">{mark}</span>
        <DialogPrimitive.Title className="min-w-0 truncate font-medium">{name}</DialogPrimitive.Title>
        {marks !== undefined && (
          <div className="flex min-w-0 shrink-[9999] items-center gap-2 overflow-hidden whitespace-nowrap text-xs text-faint-foreground">
            {marks}
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">{actions}</div>
    </header>
  );
}
