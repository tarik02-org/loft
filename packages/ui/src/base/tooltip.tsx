import { WhileHere } from "#/page/here.tsx";
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import type { ReactNode } from "react";

interface TooltipPopupProps {
  readonly side: TooltipPrimitive.Positioner.Props["side"];
  /** Beside what it stands, if that is not its trigger. */
  readonly anchor: TooltipPrimitive.Positioner.Props["anchor"];
  readonly children: ReactNode;
}

/** Nothing can be pressed in it, and it goes to the next trigger at once. */
export const TooltipPopup = ({ side, anchor, children }: TooltipPopupProps) => (
  <WhileHere>
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner
        className="pointer-events-none z-[140] max-w-(--available-width) transition-none"
        align="center"
        anchor={anchor}
        collisionPadding={5}
        data-slot="tooltip-positioner"
        side={side}
        sideOffset={4}
      >
        <TooltipPrimitive.Popup
          className="pointer-events-none relative flex max-w-80 origin-(--transform-origin) rounded-md border bg-popover text-xs leading-snug wrap-anywhere whitespace-normal text-popover-foreground shadow-md/5 transition-[scale,opacity] not-dark:bg-clip-padding before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-md)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0 data-instant:duration-0 dark:before:shadow-[0_-1px_--theme(--color-white/6%)]"
          data-slot="tooltip-popup"
        >
          <div className="min-w-0 px-2 py-1 [unicode-bidi:plaintext]" data-slot="tooltip-viewport">
            {children}
          </div>
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  </WhileHere>
);
