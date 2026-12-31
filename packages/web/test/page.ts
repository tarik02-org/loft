import { GlobalRegistrator } from "@happy-dom/global-registrator";

// A page for what cannot be told without one: `*.page.test.ts` has it before anything is loaded (`vite.config.ts`). Nothing
// is laid out in it: whatever works out its sizes itself, as the dock does, has them, and all else has none.

/** As large as a window on a computer. */
export const WIDE = { width: 1600, height: 900 };

/** And as large as a phone. */
export const PHONE = { width: 390, height: 844 };

/** Where the page is, which leads nowhere. */
export const HOST = "loft.test";

declare global {
  interface Window {
    readonly happyDOM: {
      readonly setURL: (address: string) => void;
      readonly setViewport: (size: typeof WIDE) => void;
    };
  }
}

GlobalRegistrator.register({
  url: `http://${HOST}/`,
  ...WIDE,
  // Whoever looks at it wants nothing to move.
  settings: { device: { prefersReducedMotion: "reduce" } },
});

// It has none, as nothing here covers a part of the page. Browsers say so in this way.
Object.defineProperty(window, "visualViewport", { value: null, configurable: true });

/** Whether it is hidden, or in something that takes no part in the page. */
function isOutOfReach(element: HTMLElement): boolean {
  let visibility = "";
  for (let one: HTMLElement | null = element; one !== null; one = one.parentElement) {
    if (one.inert || one.hasAttribute("inert") || one.style.contentVisibility === "hidden") {
      return true;
    }
    visibility ||= one.style.visibility;
  }
  return visibility === "hidden";
}
const focus: (this: HTMLElement, options?: FocusOptions) => void = Reflect.get(HTMLElement.prototype, "focus");
// No browser gives such a one the focus, and this page does. A tab that gets it comes to the front.
HTMLElement.prototype.focus = function focusInReach(this: HTMLElement, options?: FocusOptions) {
  if (!isOutOfReach(this)) {
    focus.call(this, options);
  }
};

/** Makes the page larger or smaller, as somebody who turns a phone or moves the edge of a window. */
export function sizePage(size: typeof WIDE): void {
  // This page tells of a query for the first time only once it is true, so it hears of the size that there is.
  window.dispatchEvent(new Event("resize"));
  window.happyDOM.setViewport(size);
}

/** Has the page be with TLS, or without it as it is at first. */
export function servePage(protocol: "http:" | "https:"): void {
  window.happyDOM.setURL(`${protocol}//${HOST}/`);
}

/** A place on the page to draw something in. */
export function placeOnPage(): HTMLElement {
  const element = document.createElement("div");
  document.body.append(element);
  return element;
}
