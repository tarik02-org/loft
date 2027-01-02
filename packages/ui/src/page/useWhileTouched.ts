import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";

/** How long it counts after the last touch, in milliseconds. */
const LASTS = 2200;

/**
 * Whether somebody is at something, for controls that hide while nobody is. `byMouse` goes on the element, and `touch` is
 * for all else that counts, such as a key.
 */
export function useWhileTouched() {
  const [isTouched, setIsTouched] = useState(false);
  const timer = useRef<number>(undefined);
  const leave = () => {
    window.clearTimeout(timer.current);
    setIsTouched(false);
  };
  const touch = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(leave, LASTS);
    setIsTouched(true);
  };
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
    },
    [],
  );
  const byMouse = {
    onPointerMove: ({ pointerType }: PointerEvent) => {
      if (pointerType === "mouse") {
        touch();
      }
    },
    onPointerLeave: ({ pointerType }: PointerEvent) => {
      if (pointerType === "mouse") {
        leave();
      }
    },
  };
  return { isTouched, touch, byMouse };
}
