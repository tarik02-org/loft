import { useLayoutEffect, useState } from "react";
import { flushSync } from "react-dom";

import { useCalm } from "#/page/appearance.ts";
import { makePace, makeSteps } from "#/text/pace.ts";

/** Not in the middle of a letter that takes two. */
const cutAt = (text: string, length: number) =>
  /[\uD800-\uDBFF]/.test(text[length - 1] ?? "") ? text.slice(0, length - 1) : text.slice(0, length);

/** A text of which more comes, as `makePace` shows it; all of it once that is over. */
export function usePaced(text: string, isComing: boolean): string {
  const [pace] = useState(() => makePace(text.length, performance.now()));
  const [steps] = useState(makeSteps);
  const [shown, setShown] = useState(text.length);
  const isPaced = useCalm() ? false : isComing;
  useLayoutEffect(() => {
    if (!isPaced) {
      return undefined;
    }
    pace.came(text.length, performance.now());
    let frame = 0;
    const show = (now: number) => {
      if (!steps.isDue(now)) {
        frame = window.requestAnimationFrame(show);
        return;
      }
      const next = pace.shownAt(now);
      const from = performance.now();
      // In this frame, or some would have none and others two.
      flushSync(() => {
        setShown(next);
      });
      steps.took(now, performance.now() - from);
      if (next < text.length) {
        frame = window.requestAnimationFrame(show);
      }
    };
    frame = window.requestAnimationFrame(show);
    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [pace, steps, text, isPaced]);
  return isPaced ? cutAt(text, shown) : text;
}
