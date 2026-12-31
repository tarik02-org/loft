import * as Excerpt from "@loft/utils/Excerpt";
import { computeAccessibleName } from "dom-accessibility-api";

import { around } from "./elementAt.ts";

// What is written in a field may be a password. An agent hears that there is something, and never what: not as a text, and
// not in the name of something around it either, which is made of all that is in it.

const EDITABLE = '[contenteditable]:not([contenteditable="false"])';
export const FIELD = `input, textarea, select, ${EDITABLE}`;

/** Whether it is a part of what somebody writes, such as a paragraph of a message. */
export function isWritten(element: Element): boolean {
  const outer = around(element);
  return outer !== undefined && (outer.matches(FIELD) || isWritten(outer));
}

/** Whether something is written in it, if it is a field. */
export const isFilled = (element: Element): boolean =>
  (element instanceof HTMLInputElement && !["checkbox", "radio"].includes(element.type) && element.value !== "") ||
  (element instanceof HTMLTextAreaElement && element.value !== "") ||
  (element.matches(EDITABLE) && element.textContent.trim() !== "");

const wordsIn = (node: Node): string => {
  if (!(node instanceof Element)) {
    return node instanceof Text ? node.data : "";
  }
  return node.matches(FIELD) ? "" : node.getAttribute("aria-label") || [...node.childNodes].map(wordsIn).join(" ");
};

const namesOf = (element: Element): ReadonlyArray<Element> =>
  (element.getAttribute("aria-labelledby") ?? "").split(/\s+/).flatMap((id) => document.getElementById(id) ?? []);
const labelsOf = (element: Element): Iterable<Element> =>
  (element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement) &&
  element.labels !== null
    ? element.labels
    : [];

/** What a screen reader calls it. The library would take what is written in a field for the name of it, or of what is around it. */
export function calledBy(element: Element): string {
  if (isWritten(element)) {
    return "";
  }
  const names = namesOf(element);
  if (names.length > 0 || element.matches(FIELD)) {
    const said = (name: string) => [element.getAttribute(name) ?? ""];
    const all = [names.map(wordsIn), said("aria-label"), [...labelsOf(element)].map(wordsIn)];
    return (
      [...all, said("placeholder"), said("title")]
        .map((words) => Excerpt.line(words.join(" ")))
        .find((words) => words !== "") ?? ""
    );
  }
  const { style: unseen } = document.createElement("i");
  unseen.display = "none";
  return Excerpt.line(
    computeAccessibleName(element, {
      computedStyleSupportsPseudoElements: false,
      getComputedStyle: (one) => (one.matches(FIELD) ? unseen : getComputedStyle(one)),
    }),
  );
}
