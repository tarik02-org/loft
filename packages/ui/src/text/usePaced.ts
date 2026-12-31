import { useLayoutEffect, useState } from "react";
import { flushSync } from "react-dom";

import { useCalm } from "#/page/appearance.ts";
import { makeComing, makePace, makeSteps, makeWords } from "#/text/pace.ts";

/** Not in the middle of a letter that takes two. */
const cutAt = (text: string, length: number) =>
  /[\uD800-\uDBFF]/.test(text[length - 1] ?? "") ? text.slice(0, length - 1) : text.slice(0, length);

/** Shows more of a text in each frame, until what `show` answers is all of it. */
function followPace(show: (now: number) => boolean): () => void {
  let frame = 0;
  const next = (now: number) => {
    if (!show(now)) {
      frame = window.requestAnimationFrame(next);
    }
  };
  frame = window.requestAnimationFrame(next);
  return () => {
    window.cancelAnimationFrame(frame);
  };
}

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
    return followPace((now) => {
      if (!steps.isDue(now)) {
        return false;
      }
      const next = pace.shownAt(now);
      const from = performance.now();
      // In this frame, or some would have none and others two.
      flushSync(() => {
        setShown(next);
      });
      steps.took(now, performance.now() - from);
      return next >= text.length;
    });
  }, [pace, steps, text, isPaced]);
  return isPaced ? cutAt(text, shown) : text;
}

/** The least time from some words to the next ones, in milliseconds. As each comes softly, nobody sees them as steps. */
const NEXT_WORDS = 70;

interface Words {
  readonly shown: string;
  /** From where on they come to light now. */
  readonly fresh: number;
}

/** The same in whole words, for who has each of them come to light: so there is less to draw than with each letter. */
export function useWords(text: string, isComing: boolean): Words {
  const [pace] = useState(() => makePace(text.length, performance.now()));
  const [words] = useState(() => makeWords(text.length));
  const [coming] = useState(() => makeComing(text.length));
  const [steps] = useState(() => makeSteps(NEXT_WORDS));
  const [{ length, fresh }, setShown] = useState({ length: text.length, fresh: text.length });
  const isCalm = useCalm();
  const isPaced = !isCalm && isComing;
  useLayoutEffect(() => {
    if (!isPaced) {
      return undefined;
    }
    const cameAt = performance.now();
    pace.came(text.length, cameAt);
    let before: number | undefined;
    return followPace((now) => {
      if (!steps.isDue(now)) {
        return false;
      }
      const next = words(text, pace.shownAt(now), now - cameAt);
      if (next !== before) {
        before = next;
        coming.showed(next, now);
        const from = performance.now();
        flushSync(() => {
          setShown({ length: next, fresh: coming.cameAt(now) });
        });
        steps.took(now, performance.now() - from);
      }
      return next >= text.length;
    });
  }, [pace, words, coming, steps, text, isPaced]);
  return { shown: isPaced ? cutAt(text, length) : text, fresh: isCalm ? text.length : fresh };
}
