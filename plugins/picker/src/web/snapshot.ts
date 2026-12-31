import { hideEvident } from "@loft/domain/evidentSecret";
import * as Excerpt from "@loft/utils/Excerpt";
import { getRole } from "dom-accessibility-api";

import { calledBy, FIELD, isFilled, isWritten } from "./fields.ts";

const MOST_LINES = 150;
const LONGEST_TEXT = 300;
const LONGEST_NAME = 60;
/** They only hold others together. */
const PLAIN = new Set(["generic", "none", "presentation"]);
const STATES = ["disabled", "checked", "expanded", "selected", "pressed", "current", "invalid", "busy"] as const;

/** Tokens are hidden before anything is cut: of half a one nobody can tell what it is. */
const quoted = (text: string, longest = LONGEST_TEXT): string =>
  `"${Excerpt.start(hideEvident(text), longest).replaceAll('"', '\\"')}"`;

const isHeard = (element: Element): boolean =>
  element.ariaHidden !== "true" && element.checkVisibility({ visibilityProperty: true });

const statesOf = (element: Element): ReadonlyArray<string> => [
  ...STATES.flatMap((state) => {
    const value = element.getAttribute(`aria-${state}`);
    const isSo = value === null ? (state === "disabled" || state === "checked") && element.matches(`:${state}`) : true;
    return !isSo || value === "false" ? [] : [value === null || value === "true" ? state : `${state}=${value}`];
  }),
  ...(isFilled(element) ? ["filled"] : []),
];

/** Some fields have no role, such as one for a password. They go by their type. */
const roleOf = (element: Element): string | null =>
  getRole(element) ?? (element instanceof HTMLInputElement ? element.type : element.matches(FIELD) ? "textbox" : null);

/** Below one that says nothing itself, its children stand in its place. */
const linesIn = (node: Node, indent: string): ReadonlyArray<string> => {
  if (node instanceof Text) {
    const text = Excerpt.line(node.data);
    return text === "" ? [] : [`${indent}- text: ${quoted(text)}`];
  }
  if (!(node instanceof Element) || !isHeard(node)) {
    return [];
  }
  const role = roleOf(node);
  const children = node.matches(FIELD) ? [] : [...(node.shadowRoot ?? node).childNodes];
  if (role === null || PLAIN.has(role)) {
    return children.flatMap((child) => linesIn(child, indent));
  }
  const name = calledBy(node);
  const said = [role, ...(name === "" ? [] : [quoted(name)]), ...statesOf(node).map((state) => `[${state}]`)];
  const inside = children.flatMap((child) => linesIn(child, `${indent}  `));
  // A button is called by its text, which need not be there twice.
  const isSaid = inside.length === 1 && inside[0]?.trim() === `- text: ${quoted(name)}`;
  return [`${indent}- ${said.join(" ")}`, ...(isSaid ? [] : inside)];
};

/** An element as it is heard, and not seen: roles, names and states, as Playwright writes them down. */
export function snapshotOf(element: Element): string {
  const lines = isWritten(element) ? [`- ${spokenOf(element)}`] : linesIn(element, "");
  const left = lines.length - MOST_LINES;
  return [...lines.slice(0, MOST_LINES), ...(left > 0 ? [`… ${left} more lines`] : [])].join("\n");
}

/** What it is in a few words: `button "Send"`. */
export function spokenOf(element: Element): string {
  const role = roleOf(element);
  const name = calledBy(element);
  return `${role === null || PLAIN.has(role) ? element.localName : role}${name === "" ? "" : ` ${quoted(name, LONGEST_NAME)}`}`;
}
