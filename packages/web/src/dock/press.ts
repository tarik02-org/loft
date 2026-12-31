import { OPENS_HERE_SELECTOR } from "@loft/ui/opens";

import type { Press } from "@loft/client/tabs/placement";

// How the person has pressed what opens something now. It is read here, once for all: from a row, a menu, the list of
// commands or a plugin, a press means the same, and nobody who opens a tab has to pass it on.

/** Then something else than the press must have opened it, such as an answer that took long. */
const LASTS_MILLISECONDS = 1000;

let last: { readonly press: Press; readonly at: number } | undefined;
const say = (press: Press) => {
  last = { press, at: performance.now() };
};

/** For what opens at once. What has to wait for something first asks before it waits. */
export const pressNow = (): Press =>
  last !== undefined && performance.now() - last.at < LASTS_MILLISECONDS ? last.press : "look";

interface Modifiers {
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
}
const pressOf = ({ altKey, ctrlKey, metaKey }: Modifiers, { button = 0, detail = 1 } = {}): Press =>
  altKey ? "side" : button === 1 || ctrlKey || metaKey ? "behind" : detail > 1 ? "keep" : "look";

/** For a button that puts what it opens beside what is there, however it is pressed. */
export const BESIDE_PRESS = { "data-press": "side" } as const;

const OPENER = "[data-opens]";
/** Links that are of the browser too. */
const LINK = `a[href^="/threads/"], ${OPENS_HERE_SELECTOR}`;
/** Where Enter chooses from a list. Elsewhere it sends a message or ends a name, whatever is held with it. */
const CHOOSER = "[role=combobox], [role=searchbox]";

const on = (event: Event, selector: string): HTMLElement | undefined => {
  const element = event.target instanceof Element ? event.target.closest(selector) : null;
  return element instanceof HTMLElement ? element : undefined;
};

// Press, the middle button would begin to scroll on Windows, and `Alt` to select in the link: no click would follow.
const onMouseDown = (event: MouseEvent) => {
  if (
    (event.button === 1 && on(event, OPENER) !== undefined) ||
    (event.button === 0 && event.altKey && on(event, LINK) !== undefined)
  ) {
    event.preventDefault();
  }
};

const onKeyDown = (event: KeyboardEvent) => {
  say(event.key === "Enter" && on(event, CHOOSER) !== undefined ? pressOf(event) : "look");
};

/** Follows what is pressed in the whole page. */
export function followPresses(): () => void {
  let isAgain = false;
  const again = (element: HTMLElement, press: Press) => {
    say(press);
    isAgain = true;
    element.click();
    isAgain = false;
  };
  const onClick = (event: MouseEvent) => {
    // What is chosen with Enter in a list is clicked by the list, which knows nothing of the keys that were held.
    if (isAgain || !event.isTrusted) {
      return;
    }
    const press = on(event, "[data-press=side]") === undefined ? pressOf(event, event) : "side";
    const link = press === "side" ? on(event, LINK) : undefined;
    if (link === undefined) {
      say(press);
    } else {
      // A browser would download the page. With the other keys it opens a tab of its own, as for any link.
      event.preventDefault();
      event.stopImmediatePropagation();
      again(link, press);
    }
  };
  const onAuxClick = (event: MouseEvent) => {
    const opener = event.button === 1 ? on(event, OPENER) : undefined;
    if (opener !== undefined) {
      event.preventDefault();
      again(opener, "behind");
    }
  };
  const capture = { capture: true };
  window.addEventListener("click", onClick, capture);
  window.addEventListener("auxclick", onAuxClick, capture);
  window.addEventListener("mousedown", onMouseDown, capture);
  window.addEventListener("keydown", onKeyDown, capture);
  return () => {
    window.removeEventListener("click", onClick, capture);
    window.removeEventListener("auxclick", onAuxClick, capture);
    window.removeEventListener("mousedown", onMouseDown, capture);
    window.removeEventListener("keydown", onKeyDown, capture);
  };
}
