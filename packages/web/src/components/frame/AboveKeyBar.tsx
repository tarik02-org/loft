import { onResize } from "@loft/ui/onResize";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { cn } from "@loft/ui/utils";
import { useLayoutEffect, useRef } from "react";

import { liftAbove } from "#/host/keyBar.ts";

interface AboveKeyBarProps {
  /** For what would be told of each step of the way as of another size. */
  readonly isAtOnce?: boolean;
  /** As wide as what it lifts, if that is not as wide as what is around it. */
  readonly className?: string;
}

/**
 * Stands below what is written in at the bottom of the window, and lifts it above the bar that an iPad with a keyboard
 * lays over the page, for as long as the focus is in what is around it. On a phone the page itself makes room.
 */
export function AboveKeyBar({ isAtOnce = false, className }: AboveKeyBarProps) {
  const room = useRef<HTMLDivElement>(null);
  const isPhone = useIsPhone();
  useLayoutEffect(() => {
    const [element, seen] = [room.current, window.visualViewport];
    if (isPhone || element === null || seen === null) {
      return undefined;
    }
    const look = () => {
      const { activeElement, documentElement } = document;
      if (seen.scale !== 1) {
        return;
      }
      const lift = liftAbove(element.getBoundingClientRect(), seen, documentElement);
      // A menu of what is lifted has the focus, and would go down with it.
      if (lift > 0 && activeElement?.closest("[data-base-ui-portal]")) {
        return;
      }
      element.style.height = element.parentElement?.contains(activeElement) === true ? `${lift}px` : "";
    };
    const listening = new AbortController();
    const { signal } = listening;
    seen.addEventListener("resize", look, { signal });
    // The bar stays as the focus goes from one field to another. It goes by itself with the last one.
    document.addEventListener("focusin", look, { signal });
    const stop = onResize([element], look);
    return () => {
      listening.abort();
      stop();
      element.style.height = "";
    };
  }, [isPhone]);
  return (
    <div
      ref={room}
      aria-hidden
      className={cn(
        "h-0 shrink-0",
        !isAtOnce && "transition-[height] duration-(--fold-duration) ease-(--fold-ease) motion-reduce:transition-none",
        className,
      )}
    />
  );
}
