import { LEAST_KEYBOARD } from "@loft/ui/screenKeyboard";
import { useLayoutEffect } from "react";

const AXES = {
  x: ["overflowX", "scrollWidth", "clientWidth"],
  y: ["overflowY", "scrollHeight", "clientHeight"],
} as const;
/** Whether something scrolls that way where a finger is, be it at its end. */
function scrollsAt(target: EventTarget | null, axis: keyof typeof AXES): boolean {
  const [overflow, whole, shown] = AXES[axis];
  for (let box = target instanceof Element ? target : null; box !== null; box = box.parentElement) {
    if (box[whole] > box[shown] && /auto|scroll/.test(getComputedStyle(box)[overflow])) {
      return true;
    }
  }
  return false;
}

/**
 * Above a keyboard, an iPhone lets a finger draw all of the page up and down where nothing scrolls, such as the message
 * field: as far as the keyboard is high. This keeps it in its place until the signal is aborted.
 */
function holdStill(signal: AbortSignal) {
  let from: Touch | undefined;
  /** What the finger does is decided by the first of its way. */
  let isHeld: boolean | undefined;
  document.addEventListener(
    "touchstart",
    ({ touches }) => {
      from = touches[0];
      isHeld = undefined;
    },
    { passive: true, signal },
  );
  document.addEventListener(
    "touchmove",
    (event) => {
      const [now] = event.touches;
      // Two look closer. And what is selected is drawn longer by its ends.
      if (
        from === undefined ||
        now === undefined ||
        event.touches.length > 1 ||
        !document.getSelection()?.isCollapsed
      ) {
        return;
      }
      const [x, y] = [Math.abs(now.clientX - from.clientX), Math.abs(now.clientY - from.clientY)];
      isHeld ??= !scrollsAt(event.target, x > y ? "x" : "y");
      if (isHeld && event.cancelable) {
        event.preventDefault();
      }
    },
    { passive: false, signal },
  );
}

/**
 * Has the page be as high as what is in sight above the keyboard, which lies over the page on some phones and makes it
 * lower on others. `styles.css` says what goes by it.
 */
export function useRoom(isPhone: boolean): void {
  useLayoutEffect(() => {
    const seen = window.visualViewport;
    if (!isPhone || seen === null) {
      return undefined;
    }
    const page = document.documentElement;
    // Not on the page itself: what is worn there is the theme's, and nothing else stays.
    const { style } = document.body;
    /** While there is a keyboard. */
    let holding: AbortController | undefined;
    const look = () => {
      // Somebody looks closer, which is no matter of ours.
      if (seen.scale !== 1) {
        return;
      }
      const hidden = Math.max(0, page.clientHeight - seen.height);
      style.setProperty("--phone-height", `${seen.height}px`);
      // Further than that is a page that bounces, and what goes after it would go the other way.
      style.setProperty("--phone-top", `${Math.min(Math.max(0, seen.offsetTop), hidden)}px`);
      const isWriting = hidden > LEAST_KEYBOARD;
      page.toggleAttribute("data-keyboard", isWriting);
      if (!isWriting) {
        holding?.abort();
        holding = undefined;
      } else if (holding === undefined) {
        holding = new AbortController();
        holdStill(holding.signal);
      }
    };
    look();
    seen.addEventListener("resize", look);
    seen.addEventListener("scroll", look);
    return () => {
      holding?.abort();
      seen.removeEventListener("resize", look);
      seen.removeEventListener("scroll", look);
      style.removeProperty("--phone-height");
      style.removeProperty("--phone-top");
      page.removeAttribute("data-keyboard");
    };
  }, [isPhone]);
}
