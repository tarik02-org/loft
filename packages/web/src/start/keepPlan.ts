import { KEPT_AS, keptPlans, placeNow, SETTINGS } from "#/start/plan.ts";
import type { Part, Plan } from "#/start/plan.ts";

// Takes the first screen from the real page as somebody leaves it, so that all of it lies where it comes again.

/** So many pages are kept, the last ones first. */
const MOST_PLANS = 8;
/** What is written further on is not missed in an outline. */
const MOST_WORDS = 160;
/** Larger ones are drawings, and no signs beside words. */
const LARGEST_SIGN = 48;

/** The library of the tabs draws their frames, which has no place for a mark of ours: so these are its own names. */
const DOCK = {
  group: ".dv-groupview",
  strip: ".dv-tabs-and-actions-container",
  tab: ".dv-tab",
} as const;
/**
 * What has a frame or a ground of its own. Anything else that has one says so with `data-planned`, and with `frame` if that
 * is drawn by something else.
 */
const DRAWN = "button, a, input, textarea, pre, [data-planned], [data-app-sidebar]";

interface Size {
  readonly width: number;
  readonly height: number;
}

const isClear = (color: string) => color === "transparent" || color === "rgba(0, 0, 0, 0)" || color.endsWith("/ 0)");
const isShown = (element: Element) => element.checkVisibility({ visibilityProperty: true, opacityProperty: true });
/** What lies over it there, if something does. What can be pressed in a whole row reaches over that, and hides nothing. */
const over = (element: Element, x: number, y: number): Element | undefined => {
  const seen = document.elementFromPoint(x, y);
  if (seen === null || seen.contains(element) || element.contains(seen)) {
    return undefined;
  }
  const { left, top, right, bottom } = seen.getBoundingClientRect();
  return x < left || x > right || y < top || y > bottom ? undefined : seen;
};
const isCovered = (element: Element, { left, top, width, height }: DOMRect) =>
  over(element, left + width / 2, top + height / 2) !== undefined;

const ALL = new DOMRect(-1e6, -1e6, 2e6, 2e6);
const cut = (one: DOMRect, by: DOMRect) => {
  const [left, top] = [Math.max(one.left, by.left), Math.max(one.top, by.top)];
  const [right, bottom] = [Math.min(one.right, by.right), Math.min(one.bottom, by.bottom)];
  return new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
};
/** Where the content of an element can be seen, as those around it may cut it off or be scrolled. */
function makeRooms() {
  const rooms = new Map<Element, DOMRect>();
  const roomOf = (element: Element | null): DOMRect => {
    if (element === null) {
      return ALL;
    }
    const known = rooms.get(element);
    if (known !== undefined) {
      return known;
    }
    const { position, overflowX, overflowY } = getComputedStyle(element);
    // What is fixed lies over all of the window, whatever it is in.
    const around = position === "fixed" ? ALL : roomOf(element.parentElement);
    const isOpen = overflowX === "visible" && overflowY === "visible";
    const room = isOpen ? around : cut(element.getBoundingClientRect(), around);
    rooms.set(element, room);
    return room;
  };
  return roomOf;
}

/** What is taken from a page: its parts, and each of their colors once. */
function makeTaken(page: Size, isMain: (element: Node) => boolean) {
  const [parts, colors] = [new Array<Part>(), new Array<string>()];
  const numberOf = (color: string) => {
    const at = colors.indexOf(color);
    return at === -1 ? colors.push(color) - 1 : at;
  };
  const roomOf = makeRooms();
  const put = (shape: Part[0], element: Node, whole: DOMRect, round: number, color?: string) => {
    const rect = cut(whole, roomOf(element.parentElement));
    const { left, top, right, bottom, width, height } = rect;
    if (width > 0 && height > 0 && right > 0 && bottom > 0 && left < page.width && top < page.height) {
      const [x, y, w, h] = [left, top, width, height].map(Math.round);
      parts.push([
        shape,
        x ?? 0,
        y ?? 0,
        w ?? 0,
        h ?? 0,
        Math.round(Math.min(round, height / 2)),
        isMain(element) ? 1 : 0,
        color === undefined ? null : numberOf(color),
      ]);
    }
  };
  return { parts, colors, put, roomOf };
}
type Taken = ReturnType<typeof makeTaken>;

const colorOf = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name);

function takeGrounds(root: Element, { put, roomOf }: Taken): void {
  for (const element of root.querySelectorAll(DRAWN)) {
    const whole = element.getBoundingClientRect();
    if (!isShown(element) || isCovered(element, whole)) {
      continue;
    }
    // Its upper part may be scrolled away under the head of the page.
    const { top } = cut(whole, roomOf(element.parentElement));
    const head = over(element, whole.left + whole.width / 2, Math.max(0, top) + 1)?.getBoundingClientRect();
    const rect =
      head === undefined ? whole : cut(whole, new DOMRect(whole.left, head.bottom, whole.width, whole.height));
    const { backgroundColor, borderTopColor, borderTopWidth, borderTopLeftRadius } = getComputedStyle(element);
    const round = parseFloat(borderTopLeftRadius) || 0;
    if (!isClear(backgroundColor)) {
      put("ground", element, rect, round, backgroundColor);
    }
    if (element.getAttribute("data-planned") === "frame") {
      put("frame", element, rect, round, colorOf("--edge"));
    } else if (parseFloat(borderTopWidth) > 0 && !isClear(borderTopColor)) {
      put("frame", element, rect, round, borderTopColor);
    }
  }
}

/** The lines between the tabs of a dock, its groups and the sidebar. */
function takeLines(root: Element, page: Size, { put }: Taken): void {
  const color = colorOf("--border");
  const line = (element: Element, x: number, y: number, width: number, height: number) => {
    put("ground", element, new DOMRect(x, y, width, height), 0, color);
  };
  const side = root.querySelector("[data-app-sidebar]");
  const end = side?.getBoundingClientRect().right ?? 0;
  if (side !== null) {
    line(side, end - 1, 0, 1, page.height);
  }
  for (const group of root.querySelectorAll(DOCK.group)) {
    const { left, top, width, height } = group.getBoundingClientRect();
    if (left > end + 2) {
      line(group, left, top, 1, height);
    }
    if (top > 2) {
      line(group, left, top, width, 1);
    }
  }
  for (const strip of root.querySelectorAll(DOCK.strip)) {
    const { left, bottom, width, height } = strip.getBoundingClientRect();
    line(strip, left, bottom - 1, width, height > 0 ? 1 : 0);
  }
  for (const tab of root.querySelectorAll(DOCK.tab)) {
    const { right, top, width, height } = tab.getBoundingClientRect();
    line(tab, right - 1, top, width > 0 ? 1 : 0, height);
  }
}

/** The signs beside words, each as large as it is. */
function takeSigns(root: Element, { put }: Taken): void {
  for (const sign of root.querySelectorAll("svg, img")) {
    const rect = sign.getBoundingClientRect();
    if (rect.width <= LARGEST_SIGN && isShown(sign) && !isCovered(sign, rect)) {
      put("words", sign, rect, 3);
    }
  }
}

/** A bar for each line of words, where it is. The words themselves are not kept. */
function takeWords(root: Element, page: Size, { put }: Taken): void {
  const words = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let count = 0;
  for (let node = words.nextNode(); node !== null && count < MOST_WORDS; node = words.nextNode()) {
    const { parentElement } = node;
    if (node.textContent?.trim() === "" || parentElement === null || !isShown(parentElement)) {
      continue;
    }
    range.selectNodeContents(node);
    /** The end of the last bar of each line: a cut-off text has a second piece where its dots are. */
    const lines = new Map<number, { left: number; right: number; readonly height: number }>();
    for (const rect of range.getClientRects()) {
      const { left, right } = rect;
      const middle = Math.round(rect.top + rect.height / 2);
      if (middle > 0 && middle < page.height && left < page.width && right - left > 3 && rect.height > 3) {
        const before = lines.get(middle);
        lines.set(middle, {
          left: Math.min(left, before?.left ?? left),
          right: Math.max(right, before?.right ?? right),
          height: Math.max(6, Math.round(rect.height * 0.42)),
        });
      }
    }
    for (const [middle, { left, right, height }] of lines) {
      if (over(parentElement, Math.max(0, left) + 1, middle) === undefined) {
        put("words", node, new DOMRect(left, middle - height / 2, right - left, height), 3);
        count += 1;
      }
    }
  }
}

function keepNow(): void {
  const { path, isPhone, isDark } = placeNow();
  const isInSettings = path.startsWith("/settings/");
  const root = document.querySelector(isInSettings ? SETTINGS : "#root");
  const dialogs = [...document.querySelectorAll("[role=dialog], [role=alertdialog]")].filter((one) =>
    one.checkVisibility(),
  ).length;
  // Something lies over it, or it is not all there: the one from before is better then.
  if (
    root === null ||
    dialogs > (isInSettings ? 1 : 0) ||
    [...root.querySelectorAll("[data-coming]")].some((coming) => coming.checkVisibility()) ||
    (!isInSettings && root.querySelector("main") === null)
  ) {
    return;
  }
  const page = { width: window.innerWidth, height: window.innerHeight };
  const taken = makeTaken(page, (element) => isInSettings || root.querySelector("main")?.contains(element) === true);
  takeGrounds(root, taken);
  if (!isPhone) {
    takeLines(root, page, taken);
  }
  takeSigns(root, taken);
  takeWords(root, page, taken);
  const { parts, colors } = taken;
  const side = Math.round(document.querySelector("[data-app-sidebar]")?.getBoundingClientRect().right ?? 0);
  const plan: Plan = { path, isPhone, isDark, ...page, side, colors, parts };
  const others = keptPlans().filter((one) => one.path !== path || one.isPhone !== isPhone || one.isDark !== isDark);
  try {
    localStorage.setItem(KEPT_AS, JSON.stringify([plan, ...others].slice(0, MOST_PLANS)));
  } catch {
    // Without room for it, the app begins with what it had before.
  }
}

/** Keeps it whenever the page may be gone next. */
export function keepPlans(): () => void {
  const onHidden = () => {
    if (document.visibilityState === "hidden") {
      keepNow();
    }
  };
  window.addEventListener("pagehide", keepNow);
  document.addEventListener("visibilitychange", onHidden);
  return () => {
    window.removeEventListener("pagehide", keepNow);
    document.removeEventListener("visibilitychange", onHidden);
  };
}
