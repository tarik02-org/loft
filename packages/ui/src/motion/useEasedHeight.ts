import { useLayoutEffect, useRef } from "react";

import { easeHeight, holdHeight } from "#/motion/foldMotion.ts";

/** For what has one element in it, whose height changes with what it says: it goes from one height to the other. */
export function useEasedHeight() {
  const element = useRef<HTMLDivElement>(null);
  const last = useRef<number>(undefined);
  useLayoutEffect(() => {
    const outer = element.current;
    const inner = outer?.firstElementChild;
    if (outer === null || !(inner instanceof HTMLElement)) {
      return;
    }
    const before = last.current;
    const letGo = before === undefined ? undefined : holdHeight(outer, before);
    const height = inner.offsetHeight;
    if (before !== undefined && before !== height) {
      easeHeight(outer, before, { isByItself: true });
    }
    letGo?.();
    last.current = height;
  });
  return element;
}
