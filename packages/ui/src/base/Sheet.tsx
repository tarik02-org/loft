import { Drawer } from "@base-ui/react/drawer";
import type { ReactNode, Ref, RefObject } from "react";

import { WhileHere } from "#/page/here.tsx";
import { useClosedByBack } from "#/base/closing.ts";
import { cn } from "#/base/utils.ts";

/** What is pressed in one: a line for a thumb, with an icon before it. */
export const SHEET_ROW =
  "flex min-h-12 w-full cursor-pointer items-center gap-3.5 rounded-(--control-radius) px-3 text-start text-base outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset enabled:active:bg-accent disabled:text-faint-foreground [&>svg]:size-5 [&>svg]:shrink-0 [&>svg]:text-muted-foreground";

interface SheetProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** What it is, for who does not see it. */
  readonly label: string;
  /** Whether it is as high as it may be, and what is in it scrolls by itself. */
  readonly isWhole?: boolean;
  /** Whether the page above it stays as it is, and can be used: for what changes something there. What is in it scrolls by itself. */
  readonly isClear?: boolean;
  /** All that lies over the page. */
  readonly ref?: Ref<HTMLDivElement>;
  /** Where the focus goes as it closes, for one with a field that takes it at once. */
  readonly finalFocus?: RefObject<HTMLElement | null>;
  readonly className?: string;
  readonly children: ReactNode;
}

/**
 * What a phone has in place of a popup: it comes from below, under the thumb, as high as what is in it, and goes with a
 * finger that draws it down.
 */
export function Sheet({
  open,
  onOpenChange,
  label,
  isWhole = false,
  isClear = false,
  ref,
  finalFocus,
  className,
  children,
}: SheetProps) {
  useClosedByBack(open, () => {
    onOpenChange(false);
  });
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange} modal={!isClear} disablePointerDismissal={isClear}>
      <WhileHere>
        <Drawer.Portal>
          {!isClear && (
            <Drawer.Backdrop className="fixed inset-0 z-50 bg-black/45 opacity-[calc(1-var(--drawer-swipe-progress))] transition-opacity duration-300 data-ending-style:opacity-0 data-starting-style:opacity-0 data-swiping:duration-0 motion-reduce:transition-none dark:bg-black/60" />
          )}
          <Drawer.Viewport
            // As high as what is in sight above a keyboard.
            className={cn(
              "fixed inset-x-0 top-(--phone-top,0px) z-50 flex h-(--phone-height,100%) items-end justify-center",
              isClear && "pointer-events-none",
            )}
          >
            <Drawer.Popup
              ref={ref}
              aria-label={label}
              finalFocus={finalFocus}
              className={cn(
                // A heading may be one long word, such as the address that a thread is called by.
                "isolate flex max-h-[calc(100%-var(--safe-top,0px)-1.5rem)] w-full ps-(--safe-left) pe-(--safe-right) transform-[translateY(var(--drawer-swipe-movement-y))] flex-col border-t border-edge bg-popover wrap-break-word text-popover-foreground shadow-[0_-18px_50px_-20px_rgb(0_0_0/45%)] transition-transform duration-300 ease-(--fold-ease) outline-none data-ending-style:transform-[translateY(100%)] data-starting-style:transform-[translateY(100%)] data-swiping:duration-0 data-swiping:select-none motion-reduce:transition-none",
                isWhole && "h-184",
                isClear && "pointer-events-auto",
                className,
              )}
            >
              <div aria-hidden className="mx-auto my-2 h-1 w-9 shrink-0 rounded-full bg-input" />
              <Drawer.Content
                className={cn(
                  "min-h-0 flex-1 pb-[max(var(--safe-bottom,0px),--spacing(3))]",
                  isWhole || isClear ? "flex flex-col" : "overflow-x-hidden overflow-y-auto overscroll-y-contain",
                )}
              >
                {children}
              </Drawer.Content>
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </WhileHere>
    </Drawer.Root>
  );
}
