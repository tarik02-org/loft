import { useRef } from "react";

const TABBABLE = "a[href], button, input, select, textarea, [contenteditable=true], [tabindex]";
/** What a person writes in. Browsers draw its ring also after a press, so that says nothing of the keyboard. */
export const FIELD =
  "input:not([type=button], [type=checkbox], [type=color], [type=file], [type=radio], [type=range], [type=submit]), textarea, [contenteditable=true]";

/**
 * Where the focus goes as something opens by a press: into the field that it begins with, to write in it, or else to all
 * of it. Another first thing, such as a link, would only have a ring that nobody asked for: some browsers draw that also
 * after a press.
 */
export function focusAfterPress(popup: HTMLElement): HTMLElement {
  const first = [...popup.querySelectorAll<HTMLElement>(TABBABLE)].find(
    (element) =>
      element.tabIndex >= 0 &&
      !element.matches(":disabled, [type=hidden], [data-slot=scroll-area-viewport]") &&
      element.closest("[hidden], [inert]") === null,
  );
  return first?.matches(FIELD) === true ? first : popup;
}

/** The same for a `PopoverPopup`. Who opens it by the keyboard goes on with it from the first thing. */
export function useFirstFocus() {
  const ref = useRef<HTMLDivElement>(null);
  return {
    ref,
    initialFocus: (openedBy: string) =>
      openedBy === "keyboard" || ref.current === null ? true : focusAfterPress(ref.current),
  };
}
