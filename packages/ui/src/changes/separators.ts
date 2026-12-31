import { firstUnfolded } from "@loft/domain/commentedLines";
import { i18n } from "@pierre/diffs";
import type { CodeView, FileDiffMetadata, ScrollAnchor } from "@pierre/diffs";

// The bars between changes, which show the lines that they stand for. The view draws them, for a mouse alone.

/** So many more lines come with a press. */
export const MORE_LINES = 20;

i18n.set({ messages: { unknownUnmodifiedLines: "More lines may follow", expandAll: "All" } });

const BUTTON = "[data-expand-button]";

const labelOf = (button: Element, lines: string): string =>
  button.hasAttribute("data-expand-all-button")
    ? `Show all ${lines}`
    : button.closest("[data-separator-wrapper]")?.querySelector("[data-expand-all-button]") === null
      ? `Show ${/^\d/.test(lines) ? lines : "more lines"}`
      : `Show the ${button.hasAttribute("data-expand-up") ? "first" : "last"} ${MORE_LINES} of ${lines}`;

/** Whether the last line of the changes is that of the file. Git says it only where that has no end. */
const isAtEnd = ({ hunks }: FileDiffMetadata): boolean => {
  const last = hunks.at(-1);
  return last?.noEOFCRAdditions === true || last?.noEOFCRDeletions === true;
};

/** Lets the keyboard go to them, and says what each does. */
export function tendSeparators(host: HTMLElement, diff: FileDiffMetadata): void {
  host.toggleAttribute("data-is-at-end", isAtEnd(diff));
  for (const button of host.shadowRoot?.querySelectorAll<HTMLElement>(BUTTON) ?? []) {
    const lines = button.closest("[data-separator]")?.querySelector("[data-unmodified-lines]")?.textContent ?? "";
    const label = labelOf(button, lines);
    if (button.ariaLabel !== label) {
      button.ariaLabel = label;
      button.tabIndex = 0;
    }
  }
}

/** What is to stay where it is as the lines come that somebody has pressed for. */
export interface HeldPlace {
  readonly path: string;
  readonly anchor: ScrollAnchor;
  /** Whoever has scrolled since looks at something else. */
  readonly scrollTop: number;
}

/**
 * The first line in sight, as the view keeps it too. But that stands below a bar at the top, and the lines that come above
 * it would never be seen. So of a bar that is pressed there, its own place is kept.
 */
export function placeToHold<Annotation>(event: Event, view: CodeView<Annotation> | undefined): HeldPlace | undefined {
  const path = event.composedPath().filter((node) => node instanceof HTMLElement);
  const pressed = path.find((node) => node.matches(`${BUTTON}, [data-unmodified-lines]`));
  const bar = path.find((node) => node.hasAttribute("data-expand-index"));
  const item = view?.getRenderedItems().find(({ element }) => path.includes(element));
  const scroller = view?.getContainerElement();
  if (pressed === undefined || bar === undefined || item?.type !== "diff" || scroller === undefined) {
    return undefined;
  }
  const { top, height } = bar.getBoundingClientRect();
  const offset = top - scroller.getBoundingClientRect().top;
  const first = view?.captureScrollAnchor();
  if (first === undefined) {
    return undefined;
  }
  const { scrollTop } = scroller;
  if (first.type !== "line" || first.viewportOffset < offset) {
    return { path: item.id, anchor: first, scrollTop };
  }
  const index = Number(bar.getAttribute("data-expand-index"));
  const isFromBelow = pressed.hasAttribute("data-expand-down") && !(event instanceof MouseEvent && event.shiftKey);
  const line = (from: boolean) =>
    firstUnfolded(item.item.fileDiff, index, { isFromBelow: from, count: MORE_LINES }, (number) =>
      item.instance.isLineInCollapsedContext(number),
    );
  // It stays over the lines from below, unless they are all that there was.
  const isLeft = isFromBelow && line(true) !== line(false);
  return {
    path: item.id,
    scrollTop,
    anchor: {
      type: "line",
      id: item.id,
      lineNumber: line(isFromBelow),
      side: "additions",
      viewportOffset: offset + (isLeft ? height : 0),
    },
  };
}

/** Where a key was pressed. The bar that it was in may be another one once the lines are there. */
export interface PressedSeparator {
  readonly host: Element;
  readonly index: string;
}

/** Presses the button that has the focus, as the view knows only of a mouse. */
export function pressSeparator(event: KeyboardEvent): PressedSeparator | undefined {
  const [button] = event.composedPath();
  if (!(button instanceof HTMLElement) || !button.matches(BUTTON) || (event.key !== "Enter" && event.key !== " ")) {
    return undefined;
  }
  event.preventDefault();
  const root = button.getRootNode();
  const index = button.closest("[data-expand-index]")?.getAttribute("data-expand-index") ?? "";
  button.click();
  return root instanceof ShadowRoot ? { host: root.host, index } : undefined;
}

/** Gives the focus back to a bar whose button was drawn anew, or to `view` if there is none any more. */
export function keepFocus({ host, index }: PressedSeparator, view: HTMLElement | undefined): void {
  const { shadowRoot, ownerDocument } = host;
  // Somebody may have gone on elsewhere meanwhile.
  if (shadowRoot === null || shadowRoot.activeElement !== null || ownerDocument.activeElement !== ownerDocument.body) {
    return;
  }
  for (const button of shadowRoot.querySelectorAll<HTMLElement>(`[data-expand-index="${index}"] ${BUTTON}`)) {
    button.focus({ preventScroll: true });
    // Beside each other there are two, of which one can't be seen.
    if (button.matches(":focus")) {
      return;
    }
  }
  view?.focus({ preventScroll: true });
}
