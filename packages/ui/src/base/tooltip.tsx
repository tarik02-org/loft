import { cn } from "#/base/utils.ts";
import { WhileHere } from "#/page/here.tsx";
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import type { ReactNode } from "react";

interface TooltipPopupProps {
  readonly row?: Element | undefined;
  readonly side: TooltipPrimitive.Positioner.Props["side"];
  /** Beside what it stands, if that is not its trigger. */
  readonly anchor?: TooltipPrimitive.Positioner.Props["anchor"];
  readonly children: ReactNode;
}

const withinRow = (row: Element) => ({
  get x() {
    return row.getBoundingClientRect().left;
  },
  y: 0,
  get width() {
    return row.getBoundingClientRect().width;
  },
  get height() {
    return window.innerHeight;
  },
});

export const TooltipPopup = ({ side, anchor, row, children }: TooltipPopupProps) => (
  <WhileHere>
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner
        className="pointer-events-none z-[140] max-w-(--available-width) transition-none"
        align="center"
        collisionBoundary={row === undefined ? undefined : withinRow(row)}
        anchor={anchor}
        collisionPadding={row === undefined ? 5 : 3}
        data-slot="tooltip-positioner"
        side={side}
        sideOffset={4}
      >
        <TooltipPrimitive.Popup
          className={cn(
            "pointer-events-none relative flex origin-(--transform-origin) rounded-md border bg-popover text-xs leading-snug wrap-anywhere whitespace-normal text-popover-foreground shadow-md/5 transition-[scale,opacity] not-dark:bg-clip-padding before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-md)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0 dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
            row !== undefined
              ? "max-w-(--available-width) overflow-hidden rounded-lg shadow-md/10 transition-[scale,opacity,translate] duration-200 ease-out data-ending-style:data-[instant=delay]:transition-none data-starting-style:translate-y-0.5 data-ending-style:translate-y-0.5 motion-reduce:transition-none"
              : "max-w-80 data-instant:duration-0",
          )}
          data-slot="tooltip-popup"
        >
          <div
            className={cn("min-w-0 [unicode-bidi:plaintext]", row === undefined ? "px-2 py-1" : "p-0.5")}
            data-slot="tooltip-viewport"
          >
            {children}
          </div>
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  </WhileHere>
);
