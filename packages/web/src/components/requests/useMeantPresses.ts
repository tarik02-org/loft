import { useDeaf } from "@loft/client/finding/deaf";
import { useCallback, useLayoutEffect, useRef } from "react";
import type { MouseEvent, RefObject } from "react";

/** In pixels: less than that leaves a finger on the same button. */
const FAR = 4;

/**
 * For `onClickCapture` around the buttons that a request is answered with: takes away each press that came right after
 * they came, changed or moved, as it was meant for what was there before. `about` is another one whenever something else is
 * there to be pressed. Keys press what has the focus, wherever that is.
 */
export function useMeantPresses(about: string, buttons: RefObject<HTMLElement | null>) {
  const deaf = useDeaf(about);
  const place = useRef(0);
  const look = useCallback(() => {
    // They are at its end, and what is over them may grow.
    const end = buttons.current?.getBoundingClientRect().bottom ?? 0;
    if (Math.abs(end - place.current) >= FAR) {
      place.current = end;
      deaf.begin();
    }
  }, [buttons, deaf]);
  useLayoutEffect(() => {
    const element = buttons.current;
    if (element === null) {
      return undefined;
    }
    look();
    const scroller = element.closest("[data-anchored-scroll]");
    const around = [scroller, ...(scroller?.children ?? [])].filter((one) => one !== null);
    /**
     * Told within the same frame, and after what is around them: what moves by itself has gone a step further by then,
     * and a conversation that stays at its end is scrolled by that. Before, they would seem to have moved.
     */
    const placed = new ResizeObserver(look);
    // Whatever moves them in a conversation makes something in it larger or smaller, or scrolls it.
    const observer = new ResizeObserver((entries) => {
      if (entries.every(({ target }) => target === element)) {
        look();
      } else {
        placed.unobserve(element);
        placed.observe(element);
      }
    });
    for (const one of [element, ...around]) {
      observer.observe(one);
    }
    const onScroll = () => {
      for (const one of around) {
        observer.unobserve(one);
        observer.observe(one);
      }
    };
    scroller?.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      placed.disconnect();
      observer.disconnect();
      scroller?.removeEventListener("scroll", onScroll);
    };
  }, [buttons, look]);
  return (event: MouseEvent) => {
    // What was not told of moved just now.
    look();
    if (event.detail > 0 && deaf.takes()) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
}
