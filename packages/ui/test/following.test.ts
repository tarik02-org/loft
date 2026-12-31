import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { END } from "../src/scroll/anchor.ts";
import type { Anchor, Rows } from "../src/scroll/anchor.ts";
import { FOLD_END, FOLD_START } from "../src/motion/foldMotion.ts";
import type * as FoldMotion from "../src/motion/foldMotion.ts";
import { holdAnchor } from "../src/scroll/holdAnchor.ts";

const { observed, motion } = vi.hoisted(() => ({
  observed: new Set<() => void>(),
  motion: { grown: 0, isShrinking: false },
}));
/** The browser's own part: it tells when something has another size. */
vi.mock("../src/page/onResize.ts", () => ({
  onResize: (_target: unknown, tell: () => void) => {
    observed.add(tell);
    return () => observed.delete(tell);
  },
}));

/** What moves by itself in it, step by step. */
vi.mock("../src/motion/foldMotion.ts", (original) =>
  original<typeof FoldMotion>().then((all) => ({ ...all, makeSteps: () => () => motion })),
);

const FRAME = 16;
const WINDOW = 600;

/** An element of a page that is laid out by hand, as there is no browser here. */
class Box extends EventTarget {
  readonly style: Record<string, string> = {};
  readonly dataset: Record<string, string> = {};
  isConnected = true;
  isContentEditable = false;
  parentElement: Box | null = null;
  clientWidth = 800;
  clientHeight = 0;
  scrollHeight = 0;
  scrollTop = 0;
  /** Where its top is on the page. */
  topNow = () => 0;
  inside: ReadonlyArray<Box> = [];
  getBoundingClientRect() {
    const top = this.topNow();
    return { top, height: this.clientHeight, bottom: top + this.clientHeight };
  }
  contains = (other: unknown): boolean => other === this || this.inside.some((box) => box.contains(other));
  querySelectorAll = () => this.inside;
  querySelector = () => null;
  matches = () => false;
  isButton = false;
  closest = () => (this.isButton ? this : null);
  compareDocumentPosition = () => 0;
  isSeen = true;
  checkVisibility = () => this.isSeen;
}

/**
 * A conversation in a window of 600 pixels, with rows of 100, and a clock that goes frame by frame. A list in it that has
 * unfolded (`isWhole`) is no window, but as high as what is in it.
 */
function conversation({ count: rowCount = 20, isWhole = false, isOpening = (): boolean => false } = {}) {
  let now = 1000;
  const frames = new Map<number, (now: number) => void>();
  let count = 0;
  observed.clear();
  const page = { selection: null as null | { isCollapsed: boolean; anchorNode: unknown } };
  const document = Object.assign(new EventTarget(), {
    hidden: false,
    documentElement: { hasAttribute: (name: string) => name === "data-calm" && isCalm },
    getSelection: () => page.selection,
  });
  let isCalm = false;
  vi.stubGlobal("Element", Box);
  vi.stubGlobal("HTMLElement", Box);
  vi.stubGlobal("Node", { DOCUMENT_POSITION_FOLLOWING: 4 });
  vi.stubGlobal("document", document);
  vi.stubGlobal("performance", { now: () => now });
  vi.stubGlobal(
    "window",
    Object.assign(new EventTarget(), {
      requestAnimationFrame: (run: (now: number) => void) => {
        count += 1;
        frames.set(count, run);
        return count;
      },
      cancelAnimationFrame: (id: number) => frames.delete(id),
    }),
  );

  const scroller = new Box();
  const content = new Box();
  const floor = new Box();
  scroller.clientHeight = WINDOW;
  scroller.inside = [content];
  const lowest = () => Number.parseFloat(floor.style["height"] ?? "") || 0;
  const room = () => Math.max(0, lowest() - content.clientHeight);
  if (isWhole) {
    const inFlow = () => (floor.style["position"] === "static" ? lowest() : 0);
    Object.defineProperties(scroller, {
      clientHeight: { get: () => content.clientHeight + inFlow() },
      scrollHeight: { get: () => Math.max(content.clientHeight + inFlow(), lowest()) },
      scrollTop: {
        get: () => 0,
        set: () => {
          // It scrolls nowhere.
        },
      },
    });
  }
  if (!isWhole) {
    let top = 0;
    const lowestTop = () => Math.max(0, content.clientHeight, lowest()) - scroller.clientHeight;
    Object.defineProperties(scroller, {
      scrollHeight: { get: () => Math.max(scroller.clientHeight, content.clientHeight, lowest()) },
      // A browser scrolls nowhere further than there is something, but a finger does.
      scrollTop: {
        get: () => (isDrawn ? top : (top = Math.min(top, Math.max(0, lowestTop())))),
        set: (to: number) => {
          top = to;
        },
      },
    });
  }
  let isDrawn = false;
  content.parentElement = scroller;
  let heights = Array.from({ length: rowCount }, () => 100);
  const topOf = (index: number) => heights.slice(0, index).reduce((sum, height) => sum + height, 0);
  const lay = () => {
    content.clientHeight = topOf(heights.length);
    content.topNow = () => -scroller.scrollTop;
    const known = content.inside;
    content.inside = heights.map((height, index) => {
      const row = known[index] ?? new Box();
      row.clientHeight = height;
      row.topNow = () => topOf(index) - scroller.scrollTop;
      return row;
    });
  };
  lay();
  const rows = (): Rows => ({
    count: heights.length,
    width: 800,
    idAt: String,
    indexOf: Number,
    placeAt: (index) => ({ top: topOf(index), height: heights[index] ?? 0 }),
    // SAFETY: the boxes have all that is asked of an element here.
    elementAt: (index) => content.inside[index] as unknown as Element,
  });
  let kept: Anchor | undefined;
  const ends: Array<boolean> = [];
  // SAFETY: the boxes have all that is asked of an element here.
  const asElement = (box: Box) => box as unknown as HTMLElement;
  const hold = holdAnchor({
    scroller: asElement(scroller),
    content: asElement(content),
    floor: asElement(floor),
    rows,
    kept: {
      read: () => kept,
      write: (anchor) => {
        kept = anchor;
      },
    },
    follow: isWhole ? "grown" : "end",
    isOpening,
    onEnd: (isAtEnd) => ends.push(isAtEnd),
  });
  const told = () => {
    for (const tell of observed) {
      tell();
    }
  };
  const pass = (milliseconds: number) => {
    const seen: Array<number> = [];
    for (const until = now + milliseconds; now < until;) {
      now += FRAME;
      const due = [...frames.values()];
      frames.clear();
      for (const run of due) {
        run(now);
      }
      seen.push(scroller.scrollTop);
    }
    return seen;
  };
  pass(1000);
  return {
    scroller,
    content,
    pass,
    page,
    document,
    room,
    /** A finger draws it further than there is something. */
    drawTo: (to: number) => {
      isDrawn = true;
      scroller.scrollTop = to;
      scroller.dispatchEvent(new Event("scroll"));
    },
    toEnd: hold.toEnd,
    beCalm: () => {
      isCalm = true;
    },
    end: () => content.clientHeight - scroller.clientHeight,
    /** Where the last row begins, from the top of the window. */
    lastTop: () => topOf(heights.length - 1) - scroller.scrollTop,
    kept: () => kept,
    isAtEnd: () => ends.at(-1),
    /** More is said in the last row, or in another one. */
    grow: (by: number, index = heights.length - 1) => {
      heights = heights.map((height, at) => (at === index ? height + by : height));
      lay();
      told();
    },
    /** As a browser measures something while only a part of a change is there. */
    shorterForAMoment: (by: number) => {
      const before = heights;
      heights = [...heights.slice(0, -1), (heights.at(-1) ?? 0) - by];
      lay();
      const cutTo = scroller.scrollTop;
      heights = before;
      lay();
      if (cutTo !== scroller.scrollTop || cutTo < content.clientHeight - scroller.clientHeight) {
        scroller.dispatchEvent(new Event("scroll"));
      }
    },
    /** The window gets another height, and more is said in the same moment. */
    resize: (to: number, by = 0) => {
      scroller.clientHeight = to;
      // It is laid out before more comes, and no longer scrolled as far.
      scroller.scrollTop = Math.min(scroller.scrollTop, scroller.scrollHeight - to);
      heights = heights.map((height, at) => (at === heights.length - 1 ? height + by : height));
      lay();
      told();
    },
    /** As a browser does what a person asks for: it scrolls, and tells of it after. */
    scroll: (by: number) => {
      scroller.scrollTop = Math.min(content.clientHeight - WINDOW, Math.max(0, scroller.scrollTop + by));
      scroller.dispatchEvent(new Event("scroll"));
    },
    tell: (at: EventTarget, type: string, more: object = {}, target: EventTarget = at) => {
      const event = Object.assign(new Event(type), more);
      Object.defineProperty(event, "target", { value: target });
      at.dispatchEvent(event);
    },
  };
}

let shown: ReturnType<typeof conversation>;
beforeEach(() => {
  shown = conversation();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it("begins at the end, and goes after it in small steps", () => {
  expect(shown.scroller.scrollTop).toBe(shown.end());
  const before = shown.scroller.scrollTop;
  shown.grow(100);
  expect(shown.scroller.scrollTop).toBe(before);
  const way = [before, ...shown.pass(1000)];
  expect(way.at(-1)).toBe(shown.end());
  const steps = way.slice(1).map((top, index) => top - (way[index] ?? 0));
  expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
  expect(Math.max(...steps)).toBeLessThan(20);
});

it("goes evenly while lines come one after another", () => {
  const way: Array<number> = [];
  for (let line = 0; line < 20; line += 1) {
    shown.grow(23);
    way.push(...shown.pass(160));
  }
  const steps = way.slice(101).map((top, index) => top - (way[index + 100] ?? 0));
  // 23 pixels in 10 frames.
  expect(Math.min(...steps)).toBeGreaterThan(1);
  expect(Math.max(...steps)).toBeLessThan(4);
});

const LETS_GO: Readonly<Record<string, () => void>> = {
  "turns the wheel up": () => shown.tell(shown.scroller, "wheel", { deltaY: -1 }),
  "scrolls up a little": () => shown.scroll(-3),
  "presses Page Up": () => shown.tell(shown.scroller, "keydown", { key: "PageUp" }),
  "selects a text": () => {
    shown.page.selection = { isCollapsed: false, anchorNode: shown.content };
    shown.tell(shown.document, "selectionchange");
  },
};
it.each(Object.entries(LETS_GO))("lets go at once when somebody %s, and does not pull back", (_name, act) => {
  shown.grow(100);
  shown.pass(48);
  act();
  const { scrollTop } = shown.scroller;
  expect(scrollTop).toBeLessThan(shown.end());
  shown.pass(200);
  shown.grow(300);
  shown.pass(500);
  expect(shown.scroller.scrollTop).toBe(scrollTop);
  expect(shown.kept()?._tag).toBe("Row");
  expect(shown.isAtEnd()).toBe(false);
});

it("lets go also of an end that is still in sight", () => {
  shown.scroll(-3);
  const { scrollTop } = shown.scroller;
  shown.grow(100);
  shown.pass(500);
  expect(shown.scroller.scrollTop).toBe(scrollTop);
});

it("takes hold again at the end, and with the button", () => {
  shown.scroll(-300);
  shown.grow(100);
  expect(shown.isAtEnd()).toBe(false);
  shown.scroll(390);
  expect(shown.kept()).toEqual(END);
  shown.grow(100);
  shown.pass(1000);
  expect(shown.scroller.scrollTop).toBe(shown.end());

  shown.scroll(-300);
  shown.toEnd();
  shown.pass(1000);
  expect(shown.scroller.scrollTop).toBe(shown.end());
  expect(shown.isAtEnd()).toBe(true);
});

it("goes on following when somebody turns the wheel down, or types", () => {
  shown.tell(shown.scroller, "wheel", { deltaY: 5 });
  shown.tell(shown.scroller, "keydown", { key: "a" });
  shown.grow(100);
  shown.pass(1000);
  expect(shown.scroller.scrollTop).toBe(shown.end());
});

it("follows on when a field beside it is a line lower for a moment, as somebody writes there", () => {
  const field = new Box();
  field.isContentEditable = true;
  shown.tell(shown.document, "keydown", { key: "Backspace" }, field);
  shown.scroll(-23);
  expect(shown.scroller.scrollTop).toBe(shown.end());
  shown.grow(100);
  shown.pass(1000);
  expect(shown.scroller.scrollTop).toBe(shown.end());
  expect(shown.isAtEnd()).toBe(true);
});

it("lets go when somebody scrolls up after they wrote in a field beside it", () => {
  const field = new Box();
  field.isContentEditable = true;
  shown.tell(shown.document, "keydown", { key: "a" }, field);
  shown.pass(48);
  shown.scroll(-23);
  shown.grow(100);
  shown.pass(500);
  expect(shown.isAtEnd()).toBe(false);
});

it("does not move what is in sight when something comes above it", () => {
  shown.grow(500, 2);
  expect(shown.scroller.scrollTop).toBe(shown.end());
});

/** Each step of a way, down as less than nothing. */
const stepsOf = (way: ReadonlyArray<number>) => way.slice(1).map((top, index) => top - (way[index] ?? 0));

it("goes down softly where the end gets shorter at once, and leaves nothing empty", () => {
  const before = shown.scroller.scrollTop;
  shown.grow(-60);
  expect(shown.scroller.scrollTop).toBe(before);
  const way = [before, ...shown.pass(500)];
  expect(way.at(-1)).toBe(shown.end());
  expect(shown.room()).toBe(0);
  expect(Math.max(...stepsOf(way))).toBeLessThanOrEqual(0);
  expect(Math.min(...stepsOf(way))).toBeGreaterThan(-20);
  expect(shown.isAtEnd()).toBe(true);
});

it("turns round where more comes while it still goes down", () => {
  const before = shown.scroller.scrollTop;
  shown.grow(-60);
  shown.pass(48);
  expect(shown.scroller.scrollTop).toBeLessThan(before);
  shown.grow(100);
  const way = [shown.scroller.scrollTop, ...shown.pass(1000)];
  expect(Math.min(...stepsOf(way))).toBeGreaterThanOrEqual(0);
  expect([way.at(-1), shown.room()]).toEqual([shown.end(), 0]);
});

it.each([false, true])(
  "leaves nothing empty under a row that somebody holds near the end; with a finger: %s",
  (isHeld) => {
    shown.scroll(-3);
    expect(shown.kept()?._tag).toBe("Row");
    const before = shown.scroller.scrollTop;
    if (isHeld) {
      shown.tell(shown.scroller, "touchstart");
    }
    for (let step = 0; step < 10; step += 1) {
      shown.grow(-9);
      shown.pass(FRAME);
    }
    // Nothing moves under a finger.
    expect([shown.scroller.scrollTop, shown.room()]).toEqual(isHeld ? [before, 87] : [shown.end(), 0]);
    shown.tell(shown.scroller, "touchend");
    expect([shown.scroller.scrollTop, shown.room()]).toEqual([shown.end(), 0]);
    // They are where they were as soon as there is something under it again.
    shown.grow(300);
    shown.pass(500);
    expect(shown.scroller.scrollTop).toBe(before);
  },
);

it("goes down with what folds away at the end, and leaves nothing empty", () => {
  shown.grow(300);
  shown.pass(1000);
  motion.isShrinking = true;
  for (let step = 0; step < 10; step += 1) {
    shown.grow(-30);
    expect([shown.scroller.scrollTop, shown.room()]).toEqual([shown.end(), 0]);
    shown.pass(FRAME);
  }
  motion.isShrinking = false;
  shown.pass(500);
  expect(shown.scroller.scrollTop).toBe(shown.end());
  expect(shown.isAtEnd()).toBe(true);
});

it("leaves nothing empty where somebody folds something at the end", () => {
  shown.grow(200);
  shown.pass(1000);
  const button = shown.content.inside[17];
  if (button === undefined) {
    throw new Error("There are 20 rows");
  }
  button.isButton = true;
  shown.tell(shown.scroller, "click", {}, button);
  shown.tell(shown.scroller, FOLD_START, {}, button);
  for (let step = 0; step < 10; step += 1) {
    shown.grow(-20);
    shown.pass(FRAME);
  }
  shown.tell(shown.scroller, FOLD_END, {}, button);
  shown.pass(500);
  expect([shown.scroller.scrollTop, shown.room()]).toEqual([shown.end(), 0]);
  expect(shown.isAtEnd()).toBe(true);
});

it("is in its place at once while nobody sees it, and right after that", () => {
  shown.scroller.isSeen = false;
  shown.grow(-60);
  expect([shown.scroller.scrollTop, shown.room()]).toEqual([shown.end(), 0]);
  shown.grow(300);
  expect(shown.scroller.scrollTop).toBe(shown.end());
  shown.scroller.isSeen = true;
  shown.grow(100);
  expect(shown.scroller.scrollTop).toBe(shown.end());
  shown.pass(1000);
  shown.grow(100);
  expect(shown.scroller.scrollTop).toBeLessThan(shown.end());
});

it("goes to the end at once for who is led there", () => {
  shown.scroll(-500);
  shown.toEnd(true);
  expect(shown.scroller.scrollTop).toBe(shown.end());
  expect(shown.isAtEnd()).toBe(true);
});

it("has nobody lose the end where it is shorter for only a moment", () => {
  shown.grow(100);
  shown.pass(48);
  shown.shorterForAMoment(200);
  shown.pass(1000);
  expect(shown.isAtEnd()).toBe(true);
  expect(shown.scroller.scrollTop).toBe(shown.end());
});

it("leaves what is last where it is while something above it folds, or comes", () => {
  shown.grow(400);
  shown.pass(1000);
  const before = shown.lastTop();
  for (let step = 0; step < 5; step += 1) {
    shown.grow(-20, 17);
    expect(shown.lastTop()).toBe(before);
    shown.grow(15, 3);
    expect(shown.lastTop()).toBe(before);
  }
});

it("goes with the lower edge of a window that gets another height, but not down for what comes at once", () => {
  shown.resize(560);
  // As a keyboard comes, step by step.
  for (let height = 550; height >= 400; height -= 10) {
    shown.pass(FRAME);
    const left = shown.end() - shown.scroller.scrollTop;
    shown.resize(height);
    expect(shown.end() - shown.scroller.scrollTop).toBeCloseTo(left, 0);
  }
  shown.pass(1000);
  shown.resize(600);
  expect(shown.scroller.scrollTop).toBe(shown.end());
  expect(shown.room()).toBe(0);
  // A message is sent: the field gets lower, and there it is.
  shown.resize(500);
  shown.pass(1000);
  const before = shown.scroller.scrollTop;
  shown.resize(600, 130);
  expect([before, ...shown.pass(500)].every((top, index, all) => top >= (all[index - 1] ?? 0))).toBe(true);
  expect(shown.scroller.scrollTop).toBe(before + 30);
});

it("rests soon after a line", () => {
  shown.grow(24);
  const steps = shown.pass(1000);
  expect(steps.findIndex((top) => top === shown.end()) * FRAME).toBeLessThan(300);
});

it("shows at once what was there before it was opened", () => {
  let isOpening = true;
  const opened = conversation({ isOpening: () => isOpening });
  opened.grow(300);
  expect(opened.scroller.scrollTop).toBe(opened.end());
  isOpening = false;
  opened.grow(300);
  expect(opened.scroller.scrollTop).toBeLessThan(opened.end());
});

it("moves nothing while a button is held down on it", () => {
  const before = shown.scroller.scrollTop;
  shown.tell(shown.scroller, "pointerdown", { pointerType: "mouse" }, shown.content);
  shown.grow(100);
  shown.pass(500);
  expect(shown.scroller.scrollTop).toBe(before);
  shown.tell(window, "pointerup", { pointerType: "mouse" });
  shown.pass(1000);
  expect(shown.scroller.scrollTop).toBe(shown.end());
});

it("is there at once when nothing is to move", () => {
  shown.beCalm();
  shown.grow(100);
  expect(shown.scroller.scrollTop).toBe(shown.end());
});

// An iPhone lets a finger draw it further than its ends, and brings it back by itself.
it.each([false, true])("does not break off a bounce at the end, with less motion or without: %s", (isCalm) => {
  if (isCalm) {
    shown.beCalm();
  }
  shown.tell(shown.scroller, "touchstart");
  shown.drawTo(shown.end() + 60);
  shown.tell(shown.scroller, "touchend");
  shown.pass(100);
  expect(shown.scroller.scrollTop).toBe(shown.end() + 60);
  shown.drawTo(shown.end());
  shown.grow(100);
  shown.pass(1000);
  expect(shown.scroller.scrollTop).toBe(shown.end());
});

it("does not break off a bounce at the end that begins while it goes there", () => {
  shown.grow(100);
  shown.pass(48);
  shown.drawTo(shown.end() + 60);
  shown.pass(200);
  expect(shown.scroller.scrollTop).toBe(shown.end() + 60);
});

it("does not break off a bounce at the top, whatever comes below meanwhile", () => {
  shown.scroll(-10_000);
  shown.drawTo(-60);
  shown.grow(100);
  shown.pass(200);
  expect(shown.scroller.scrollTop).toBe(-60);
});

it("goes nowhere under a finger", () => {
  shown.grow(100);
  shown.pass(48);
  shown.tell(shown.scroller, "touchstart");
  const { scrollTop } = shown.scroller;
  shown.pass(500);
  expect(shown.scroller.scrollTop).toBe(scrollTop);
  shown.tell(shown.scroller, "touchend");
  shown.pass(1000);
  expect(shown.scroller.scrollTop).toBe(shown.end());
});

it("leaves no gap below when several rows of a list unfold at once", () => {
  const list = conversation({ count: 4, isWhole: true });
  const [first, , third] = list.content.inside;
  const both = [first, third].flatMap((row) => row ?? []);
  for (const row of both) {
    row.isButton = true;
    list.tell(list.scroller, "click", {}, row);
    list.tell(list.scroller, FOLD_START, {}, row);
  }
  for (let frame = 0; frame < 10; frame += 1) {
    list.grow(30, 0);
    list.grow(30, 2);
    list.pass(FRAME);
  }
  for (const row of both) {
    list.tell(list.scroller, FOLD_END, {}, row);
  }
  expect(list.room()).toBe(0);
  expect(list.scroller.clientHeight).toBe(list.content.clientHeight);
});
