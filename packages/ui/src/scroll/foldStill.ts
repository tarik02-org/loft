import { FOLD_END, FOLD_START } from "#/motion/foldMotion.ts";
import type { ScrollPlace } from "#/scroll/scrollPlace.ts";

/** Something that stays where it is on the screen while other things unfold and fold. */
interface Still {
  readonly element: Element;
  /** From the top edge of what is in sight. */
  readonly top: number;
}

/**
 * On what is pressed and stays where it is, though it is under what it unfolds: what stands between the two is what one
 * reads.
 */
export const KEEPS_PLACE = "data-keeps-place";

const PRESSED = "button, summary, a, [role='button'], [aria-expanded]";

interface FoldStillOptions {
  readonly scroller: Element;
  readonly place: Pick<ScrollPlace, "topIn">;
  readonly signal: AbortSignal;
  /** From now on something stays. */
  readonly onStart: () => void;
  /** All has folded that did. It still stays, until it is let go. */
  readonly onEnd: (still: Still) => void;
}

/** Finds what is to stay while something folds: what a person pressed for it, or what they read. */
export function makeFoldStill({ scroller, place, signal, onStart, onEnd }: FoldStillOptions) {
  /** What was pressed in this frame, and where it was before anything came of it. */
  let pressed: Still | undefined;
  let still: Still | undefined;
  /** How many things fold now. */
  let folding = 0;

  const onPress = ({ target }: Event) => {
    const element = target instanceof Element ? target.closest(PRESSED) : null;
    if (element === null || !scroller.contains(element)) {
      return;
    }
    pressed = { element, top: place.topIn(element) };
    window.requestAnimationFrame(() => {
      pressed = undefined;
    });
  };
  const onFoldStart = (event: Event) => {
    const fold = event.target;
    folding += 1;
    if (pressed === undefined || !(fold instanceof Element) || !scroller.contains(pressed.element)) {
      return;
    }
    const { element } = pressed;
    const isBelow =
      !fold.contains(element) && (fold.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    // Who asks for more of a text by the button under it goes on reading where they were. Who folds it keeps the button.
    const isMore =
      isBelow && !element.hasAttribute(KEEPS_PLACE) && event instanceof CustomEvent && event.detail === true;
    onStart();
    still = isMore ? { element: fold, top: place.topIn(fold) } : pressed;
  };
  const onFoldEnd = () => {
    folding = Math.max(0, folding - 1);
    if (folding === 0 && still !== undefined) {
      onEnd(still);
    }
  };

  for (const type of ["click", "keydown"]) {
    scroller.addEventListener(type, onPress, { capture: true, signal });
  }
  scroller.addEventListener(FOLD_START, onFoldStart, { signal });
  scroller.addEventListener(FOLD_END, onFoldEnd, { signal });
  return {
    now: () => still,
    letGo: () => {
      still = undefined;
    },
  };
}
