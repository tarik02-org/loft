import { WIDE } from "./page.ts";

// As much of a layout as a conversation needs: it fills the window, and its rows are one below the other, all of one
// height. So what is near is drawn, and it can be told what is in sight. All else on the page has no size.

const SCROLLER = "[data-anchored-scroll]";
const ROW = "[data-anchor]";
/** With the room of what is not read, which is as high as a row here. */
const LAID = `${ROW}, [data-gap]`;
const HIGH = 100;

/** Rows may have others in them, which are where these are. */
const rowsOf = (scroller: Element) =>
  [...scroller.querySelectorAll(LAID)].filter((row) => row.parentElement?.closest(LAID) === null);
const outermost = (element: Element): Element | null => {
  const row = element.closest(LAID);
  const around = row?.parentElement?.closest(LAID) ?? null;
  return around === null ? row : outermost(around);
};
const heightOf = (scroller: Element) => rowsOf(scroller).length * HIGH;

/** How far down it can be scrolled where there is less: something that lies in it from its top says so. */
const floorOf = ({ lastElementChild: floor }: Element) =>
  floor instanceof HTMLElement ? Number.parseFloat(floor.style.height) || 0 : 0;

let room = 0;
/** Has so much be free at the left of a conversation. */
export const leaveRoom = (pixels: number): void => {
  room = pixels;
};

const NOWHERE = new DOMRect(0, 0, 0, 0);
function placeOf(element: Element | null | undefined): DOMRect {
  if (element === null || element === undefined) {
    return NOWHERE;
  }
  const scroller = element.closest(SCROLLER);
  if (scroller === null) {
    // What is around it is as large, as the find bar is there too.
    const isAround = [...element.children].some(
      (child) => child.matches(SCROLLER) || child.firstElementChild?.matches(SCROLLER) === true,
    );
    return isAround ? new DOMRect(0, 0, WIDE.width, WIDE.height) : NOWHERE;
  }
  if (element === scroller) {
    return new DOMRect(0, 0, WIDE.width, WIDE.height);
  }
  const row = outermost(element);
  if (row !== null) {
    return new DOMRect(room, rowsOf(scroller).indexOf(row) * HIGH - scroller.scrollTop, WIDE.width, HIGH);
  }
  const isFloor = element === scroller.lastElementChild;
  return new DOMRect(room, -scroller.scrollTop, WIDE.width, isFloor ? floorOf(scroller) : heightOf(scroller));
}

let elsewhere: (element: HTMLElement) => DOMRect | undefined = () => undefined;
/** Has something that is in no conversation have a place too. */
export const placeElsewhere = (place: typeof elsewhere): void => {
  elsewhere = place;
};

const scrolled = new WeakMap<Element, number>();
Object.defineProperties(HTMLElement.prototype, {
  getBoundingClientRect: {
    value(this: HTMLElement) {
      return elsewhere(this) ?? placeOf(this);
    },
  },
  clientHeight: {
    get(this: HTMLElement) {
      return placeOf(this).height;
    },
  },
  scrollHeight: {
    get(this: HTMLElement) {
      return this.matches(SCROLLER) ? Math.max(WIDE.height, heightOf(this), floorOf(this)) : placeOf(this).height;
    },
  },
  scrollTop: {
    get(this: HTMLElement) {
      return scrolled.get(this) ?? 0;
    },
    set(this: HTMLElement, top: number) {
      const next = Math.min(Math.max(0, top), this.scrollHeight - this.clientHeight);
      if (next !== this.scrollTop) {
        scrolled.set(this, next);
        // Browsers tell of it with the next frame.
        window.requestAnimationFrame(() => {
          this.dispatchEvent(new Event("scroll"));
        });
      }
    },
  },
});
Object.defineProperty(Range.prototype, "getBoundingClientRect", {
  value(this: Range) {
    const { startContainer } = this;
    return placeOf(startContainer instanceof Element ? startContainer : startContainer.parentElement);
  },
});

// What is marked without changing the page, as a search does.
Object.defineProperty(Object.getPrototypeOf(CSS), "highlights", { value: new Map<string, ReadonlySet<Range>>() });
Object.assign(globalThis, { Highlight: Set });

/** The words that are marked by this name of the styles. */
export const marked = (name: string): ReadonlyArray<string> =>
  [...((CSS.highlights as unknown as ReadonlyMap<string, ReadonlySet<Range>>).get(name) ?? [])].map(String);

/** What scrolls a conversation. */
export const scrollerIn = (page: Element): HTMLElement | null => page.querySelector<HTMLElement>(SCROLLER);

/** How many rows a conversation has, also those that are too far away to be drawn. */
export const countRows = (page: Element): number => page.querySelectorAll(ROW).length;

/** The row that says this, wherever it is, if it is drawn. */
export const rowSaying = (page: Element, text: string): Element | undefined =>
  [...page.querySelectorAll(ROW)].find((row) => row.textContent.includes(text));

/** What the rows say that somebody sees. */
export const rowsInSight = (page: Element): ReadonlyArray<string> =>
  [...page.querySelectorAll(ROW)].flatMap((row) => {
    const { top, bottom } = row.getBoundingClientRect();
    return bottom > 0 && top < WIDE.height ? [row.textContent] : [];
  });
