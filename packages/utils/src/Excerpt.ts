// Parts of texts that are too long to be shown or told whole. None begins or ends with half of a character, and none is
// longer than was asked for, with its mark.

const MARK = "…";

const isIn = (code: number, from: number, to: number): boolean => code >= from && code <= to;
/** Whether a place is in the middle of a character that takes two, such as an emoji. */
const isWithinOne = (text: string, at: number): boolean =>
  isIn(text.charCodeAt(at - 1), 0xd800, 0xdbff) && isIn(text.charCodeAt(at), 0xdc00, 0xdfff);

/** How a text begins, without a sign that there was more. */
export const clip = (text: string, longest: number): string =>
  (text.length > longest ? text.slice(0, isWithinOne(text, longest) ? longest - 1 : longest) : text).toWellFormed();

/** How a text ends, without a sign that there was more. */
export const clipEnd = (text: string, longest: number): string => {
  const at = text.length - longest;
  return (at > 0 ? text.slice(isWithinOne(text, at) ? at + 1 : at) : text).toWellFormed();
};

/** How a text begins: `The quick…`. */
export const start = (text: string, longest: number): string =>
  text.length > longest ? `${clip(text, longest - MARK.length).trimEnd()}${MARK}` : text.toWellFormed();

/** How a text ends: `…lazy dog`. */
export const end = (text: string, longest: number): string =>
  text.length > longest ? `${MARK}${clipEnd(text, longest - MARK.length).trimStart()}` : text.toWellFormed();

/** How a text begins, for who may ask for the rest, and how they do: `The quick… [34 more characters]`. That note comes on top. */
export const counted = (text: string, longest: number, how?: string): string => {
  const shown = clip(text, longest);
  const left = text.length - shown.length;
  return left > 0 ? `${shown}${MARK} [${left} more characters${how === undefined ? "" : `: ${how}`}]` : shown;
};

/** A text on one line, with one space wherever there was any. */
export const line = (text: string): string => text.replaceAll(/\s+/g, " ").trim();
