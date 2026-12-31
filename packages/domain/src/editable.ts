import { MAX_VIEW } from "./View.ts";
import { linesWithHidden } from "./hiddenText.ts";

// Which texts `CodeEditor` can change without changing more than the person does.

/** So that all of it can be kept, where each character may take two. */
const LONGEST = MAX_VIEW / 2;
const BREAKS = /\r\n|\r|\n/g;

/** Why a text is only shown, in words for the person; nothing for one that can be changed. */
export function whyOnlyShown(text: string): string | undefined {
  if (text.length > LONGEST) {
    return "This file is too long to edit.";
  }
  // The editor has one kind for all of a file, and would change every line.
  if (new Set(text.match(BREAKS)).size > 1) {
    return "This file has mixed line endings, so it can't be edited.";
  }
  const [first] = linesWithHidden(text);
  return first === undefined ? undefined : `Line ${first} has hidden characters, so this file can't be edited.`;
}

/** Longer lines are not wrapped: it takes long to find where each part of one begins. */
const LONGEST_WRAPPED = 20_000;
export const canWrap = (text: string): boolean => text.split("\n").every(({ length }) => length <= LONGEST_WRAPPED);
