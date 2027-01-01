import { onResize } from "#/page/onResize.ts";
import { cn } from "#/base/utils.ts";
import { useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";

/** A name that is cut to less than this says nothing any more, in pixels. */
const LEAST_NAME = 40;
/** The name on a control. What a number says has no such class, and stays. */
const NAMES = "button > span.truncate";

/**
 * Under the message field: at the left what the thread works with, and at the right the model. The left gives way. First
 * go words that say no more than their icon (`data-yields`), so that names stay. Then those get shorter, then only the
 * icons are left, and those are scrolled where even they are too many.
 */
export function ComposerStrip({
  model,
  isWithin = false,
  children,
}: {
  readonly model: ReactNode;
  /** Whether it is in the field itself, as on a phone. Then all names stay, and one scrolls to the last of them. */
  readonly isWithin?: boolean;
  readonly children: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const left = row.current;
    if (left === null || isWithin) {
      return undefined;
    }
    // Measured with the names each time, and before anything is drawn: how much room they need changes with them.
    const fit = () => {
      delete left.dataset["yields"];
      delete left.dataset["compact"];
      delete left.dataset["scrolls"];
      const isCutTo = (least: number) =>
        left.scrollWidth > left.clientWidth ||
        [...left.querySelectorAll(NAMES)].some(
          ({ scrollWidth, clientWidth }) => scrollWidth > clientWidth && clientWidth < least,
        );
      // A long name is cut also where there is room.
      const end = left.lastElementChild?.getBoundingClientRect().right ?? 0;
      if (end >= left.getBoundingClientRect().right - 1 && isCutTo(Infinity)) {
        left.dataset["yields"] = "";
      }
      if (isCutTo(LEAST_NAME)) {
        left.dataset["compact"] = "";
        if (left.scrollWidth > left.clientWidth) {
          left.dataset["scrolls"] = "";
        }
      }
    };
    fit();
    const stop = onResize([left], fit);
    const changes = new MutationObserver(fit);
    changes.observe(left, { childList: true, characterData: true, subtree: true });
    return () => {
      stop();
      changes.disconnect();
    };
  }, [isWithin]);
  return (
    <div
      className={cn(
        "relative flex w-full items-center gap-2 overflow-x-clip text-muted-foreground",
        !isWithin && "bg-background/(--glass-opacity) glass px-2 pt-2",
      )}
    >
      <div
        ref={row}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overflow-y-hidden bars-none *:min-w-0 *:shrink data-compact:gap-0 data-compact:*:shrink-0 data-yields:[&_[data-yields]]:hidden data-compact:[&_[data-more]]:hidden data-scrolls:overscroll-x-contain data-scrolls:pe-4 data-scrolls:mask-r-from-[calc(100%-1rem)] data-compact:[&_button>.lucide-chevron-down]:hidden data-compact:[&_button>span.truncate]:hidden",
          isWithin && "gap-2 *:shrink-0",
        )}
      >
        {children}
      </div>
      {model !== null && <div className="flex max-w-[45%] min-w-0 shrink-0 justify-end">{model}</div>}
    </div>
  );
}
