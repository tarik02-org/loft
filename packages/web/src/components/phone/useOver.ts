import { onResize } from "@loft/ui/onResize";
import { useLayoutEffect, useState } from "react";
import type { RefObject } from "react";

/**
 * On a phone the message field lies over the end of the conversation, and a sheet may lie over more of it: says on the
 * page how much of it, so that the last row can be scrolled up from under them. Answers with what the field takes, in
 * pixels.
 */
export function useOver(
  page: RefObject<HTMLElement | null>,
  field: RefObject<HTMLElement | null>,
  sheet: HTMLElement | null,
  isPhone: boolean,
) {
  const [over, setOver] = useState(0);
  useLayoutEffect(() => {
    const [outer, inner] = [page.current, field.current];
    if (!isPhone || outer === null || inner === null) {
      return undefined;
    }
    const look = () => {
      outer.style.setProperty("--over-bottom", `${Math.max(inner.offsetHeight, sheet?.offsetHeight ?? 0)}px`);
      setOver(inner.offsetHeight);
    };
    look();
    return onResize(sheet === null ? [inner] : [inner, sheet], look);
  }, [page, field, sheet, isPhone]);
  useLayoutEffect(() => {
    const outer = page.current;
    return isPhone
      ? () => {
          outer?.style.removeProperty("--over-bottom");
          setOver(0);
        }
      : undefined;
  }, [page, isPhone]);
  return over;
}
