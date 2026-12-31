// Rows of code and blocks of a text both say in which line of the file they begin, with `data-anchor`. So a place in one
// is found in the other. What is longer than a line is taken to have its lines at equal distances.

import { ROOM_ABOVE } from "#/scroll/AnchoredScroll.tsx";

interface Row {
  readonly element: Element;
  readonly line: number;
  readonly top: number;
}

const rowsIn = (root: Element): ReadonlyArray<Row> =>
  [...root.querySelectorAll<HTMLElement>("[data-anchor]")].map((element) => ({
    element,
    line: Number(element.dataset["anchor"]),
    top: element.getBoundingClientRect().top,
  }));

/** How high a row is with the room below it, and how many lines it stands for. */
function extentOf({ element, line, top }: Row, next: Row | undefined) {
  const lines = (next?.line ?? line + 1) - line;
  return { lines: Math.max(1, lines), height: (next?.top ?? element.getBoundingClientRect().bottom) - top };
}

/** The line at the top of what is in sight, where `showTop` puts one, with how much of it is above that. */
export function lineAtTop(root: Element): number {
  const scroller = root.querySelector("[data-anchored-scroll]");
  if (scroller === null || scroller.scrollTop === 0) {
    return 1;
  }
  const edge = scroller.getBoundingClientRect().top + ROOM_ABOVE;
  const rows = rowsIn(scroller);
  const at = rows.findLastIndex(({ top }) => top <= edge);
  const row = rows[at];
  if (row === undefined) {
    return 1;
  }
  const { lines, height } = extentOf(row, rows[at + 1]);
  return row.line + lines * Math.min(1, height <= 0 ? 0 : (edge - row.top) / height);
}

/** Unfolds what something is in, as it is on no place of the page otherwise. */
export function unfoldAround(node: Node): void {
  const closed = "details:not([open])";
  const start = node instanceof Element ? node : node.parentElement;
  for (let box = start?.closest(closed); box instanceof HTMLDetailsElement; box = box.closest(closed)) {
    box.open = true;
  }
}

/** Where a line is: in which row, and how far below its beginning. */
export function placeOfLine(
  root: Element,
  line: number,
): { readonly row: Element; readonly below: number } | undefined {
  const rows = rowsIn(root);
  const at = Math.max(
    0,
    rows.findLastIndex((row) => row.line <= line),
  );
  const row = rows[at];
  if (row === undefined) {
    return undefined;
  }
  const { lines, height } = extentOf(row, rows[at + 1]);
  return { row: row.element, below: Math.max(0, height * Math.min(1, (line - row.line) / lines)) };
}
