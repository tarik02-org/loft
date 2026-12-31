import { onResize } from "@loft/ui/onResize";
import { useLayoutEffect, useState } from "react";
import type { RefObject } from "react";

/**
 * On a phone the message field lies over the end of the conversation: says on the page how much of it, so that the last
 * row can be scrolled up from under it, and answers with that, in pixels.
 */
export function useOver(page: RefObject<HTMLElement | null>, field: RefObject<HTMLElement | null>, isPhone: boolean) {
  const [over, setOver] = useState(0);
  useLayoutEffect(() => {
    const [outer, inner] = [page.current, field.current];
    if (!isPhone || outer === null || inner === null) {
      return undefined;
    }
    const look = () => {
      const height = inner.offsetHeight;
      outer.style.setProperty("--over-bottom", `${height}px`);
      setOver(height);
    };
    look();
    const stop = onResize([inner], look);
    return () => {
      stop();
      outer.style.removeProperty("--over-bottom");
      setOver(0);
    };
  }, [page, field, isPhone]);
  return over;
}
