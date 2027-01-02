// Markdown while it is written: what is finished stays as it is, and what is half written shows what it will be.

const FENCE = /^\s*(?:>\s*|[-+*]\s+|\d+[.)]\s+)*(?<mark>`{3,}|~{3,})(?<rest>.*)\r?$/;

/** Which fence is open after each line; one with something behind it does not close another. */
function fenceAfter(open: string | undefined, line: string): string | undefined {
  const { mark, rest = "" } = FENCE.exec(line)?.groups ?? {};
  if (mark === undefined) {
    return open;
  }
  if (open === undefined) {
    return mark.startsWith("`") && rest.includes("`") ? undefined : mark;
  }
  return mark.startsWith(open) && rest.trim() === "" ? undefined : open;
}

/** What means something for all of a text, or goes over empty lines. */
const REACHES_FAR = /^ {0,3}(?:\[[^\]]+\]:|<(?:!|\?|pre|script|style|textarea))/im;
/** What may go on after an empty line, or belongs to what is before it. */
const GOES_ON = /^(?:\s|[-+*]\s|\d+[.)]\s|[-+*]$|\d+[.)]?$|$)/;

interface Part {
  /** Where in the whole text it begins. */
  readonly start: number;
  readonly text: string;
}

/**
 * Cuts Markdown into parts that mean the same by themselves. As more is written only the last one changes, so nothing
 * before it has to be read again.
 */
export function partsOf(text: string): ReadonlyArray<Part> {
  if (REACHES_FAR.test(text)) {
    return [{ start: 0, text }];
  }
  const parts: Array<Part> = [];
  let start = 0;
  let at = 0;
  let fence: string | undefined;
  let isAfterEmpty = false;
  for (const line of text.split("\n")) {
    if (fence === undefined && isAfterEmpty && !GOES_ON.test(line)) {
      parts.push({ start, text: text.slice(start, at) });
      start = at;
    }
    fence = fenceAfter(fence, line);
    isAfterEmpty = line.trim() === "";
    at += line.length + 1;
  }
  return [...parts, { start, text: text.slice(start) }];
}

/** Where the line begins that opens a fence which nothing closes: nowhere in a text where each is closed. */
export function openFenceIn(text: string): number {
  let fence: string | undefined;
  let start = 0;
  let at = 0;
  for (const line of text.split("\n")) {
    const after = fenceAfter(fence, line);
    start = fence === undefined ? at : start;
    fence = after;
    at += line.length + 1;
  }
  return fence === undefined ? Number.POSITIVE_INFINITY : start;
}

/** What ends the paragraph before it: a heading, a point of a list, a row of a table, a quote or a fence. */
const ENDS_BEFORE = /^\s*(?:#{1,6}\s|[-+*]\s|\d{1,9}[.)]\s|\||>|`{3}|~{3})/;
/** So many lines of code are held back at most, where none of them is empty. */
const HELD_LINES = 12;

/**
 * As much of a text that is being written as will stay as it is: whole paragraphs, points of a list and rows of a table.
 * Of code it is what is before its last empty line, as nobody wants to wait for all of a long one.
 */
export function endedOf(text: string): string {
  const lines = text.split("\n");
  let ended = 0;
  let endedLine = 0;
  let at = 0;
  let fence: string | undefined;
  for (const [index, line] of lines.entries()) {
    const next = at + line.length + 1;
    // Of the last one nobody knows yet what it will be, but for what it begins with.
    const isWhole = index < lines.length - 1;
    const after = fenceAfter(fence, line);
    const endsHere =
      fence === undefined ? (isWhole && line.trim() === "") || ENDS_BEFORE.test(line) : line.trim() === "" && isWhole;
    if (endsHere || (fence !== undefined && index - endedLine >= HELD_LINES)) {
      ended = at;
      endedLine = index;
    }
    // Right behind it: the end of a fence, and a heading.
    if (isWhole && ((fence !== undefined && after === undefined) || (fence === undefined && /^#{1,6}\s/.test(line)))) {
      ended = next;
      endedLine = index + 1;
    }
    fence = after;
    at = next;
  }
  return text.slice(0, ended);
}

/** A line that is only the beginning of something, such as of a list, a heading or a rule. */
const BEGINS =
  /^\s*(?:(?:[-+*>]\s*|\d{1,9}[.)]\s+)*(?:[-+*>]|\d{1,9}[.)]?|#{1,6}|`{1,2}|~{1,2}|\[[ xX]?\]?)|[-=*_\s]{2,}|\|)\s*$/;
const RULED = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

/** Without the rows of a table that is not known to be one yet. */
function withoutHead(lines: ReadonlyArray<string>): ReadonlyArray<string> {
  // Nothing is said yet of what comes after a line that has just ended.
  const end = lines.length - (lines.at(-1) === "" ? 1 : 0);
  const start = lines.slice(0, end).findLastIndex((line) => !line.trimStart().startsWith("|")) + 1;
  const isTable = lines.length > start + 2 && RULED.test(lines[start + 1] ?? "");
  return start === end || isTable ? lines : lines.slice(0, start);
}

/** Ends what is open in a line, and leaves out signs of which nobody knows yet what they are. */
function closed(line: string): string {
  let text = line;
  /** The same with nothing in it that is code. */
  let plain = "";
  let code = "";
  for (let at = 0; at < line.length;) {
    const run = /^`+/.exec(line.slice(at))?.[0];
    if (run === undefined) {
      plain += line[at];
      at += 1;
      continue;
    }
    const rest = line.slice(at + run.length);
    const end = [...rest.matchAll(/`+/g)].find(([other]) => other.length === run.length)?.index;
    if (end === undefined) {
      const inside = rest.replace(/`+$/, "");
      text = inside.trim() === "" ? line.slice(0, at) : line.slice(0, at + run.length) + inside;
      code = inside.trim() === "" ? "" : run;
      plain += " ".repeat(text.length - at).replace(/ $/, "x");
      break;
    }
    const length = 2 * run.length + end;
    plain += "x".repeat(length);
    at += length;
  }
  if (code === "") {
    const link = /(?<image>!?)\[(?<label>[^[\]]*)(?:\]?|\]\([^()\s]*(?:\s[^()]*)?)$/.exec(plain);
    if (link !== null) {
      const begin = link.index + (link.groups?.["image"] ?? "").length + 1;
      const label = link.groups?.["label"] ?? "";
      // An image has no words, and a number in brackets is mostly just that.
      const length = link.groups?.["image"] === "!" || /^\d*$/.test(label) ? 0 : label.length;
      text = text.slice(0, link.index) + text.slice(begin, begin + length);
      plain = plain.slice(0, link.index) + label.slice(0, length);
    }
    // An address that nobody has named may still get longer, and be another one then. One in `<>` is shown without them.
    const address = /(?:(?<!\]\()https?:\/\/|<)[^\s<>]*$/.exec(plain);
    if (address !== null) {
      text = text.slice(0, address.index);
      plain = plain.slice(0, address.index);
    }
    // Also those that end something: that is done below, whether there are all of them or not.
    const signs = /(?:[*_~]+|(?<=^|\s)!)$/.exec(plain);
    if (signs !== null) {
      text = text.slice(0, signs.index);
      plain = plain.slice(0, signs.index);
    }
  }
  const open = endsOf(plain);
  return (open.length === 0 && code === "" ? text : text.trimEnd()) + code + open.toReversed().join("");
}

/** The signs of emphasis that are open at the end of a line, in the order in which they were opened. */
function endsOf(plain: string): ReadonlyArray<string> {
  const open: Array<string> = [];
  for (const { 0: run, index } of plain.matchAll(/\*+|_+|~{2,}/g)) {
    const before = plain[index - 1] ?? " ";
    const after = plain[index + run.length] ?? " ";
    const signs = run.length === 3 ? [run.slice(0, 2), run.slice(0, 1)] : [run];
    const isInWord = run.startsWith("_") && /\w/.test(before) && /\w/.test(after);
    for (const sign of before.trim() === "" ? signs : signs.toReversed()) {
      const at = open.lastIndexOf(sign);
      if (isInWord) {
        continue;
      }
      if (at !== -1 && before.trim() !== "") {
        open.length = at;
      } else if (after.trim() !== "" && sign.length <= 2) {
        open.push(sign);
      }
    }
  }
  return open;
}

/** The last part of a text that is still written, so that nothing is seen of signs that will be something else. */
export function asWritten(part: string): string {
  const lines = part.split("\n");
  const last = lines.at(-1) ?? "";
  let fence: string | undefined;
  for (const line of lines.slice(0, -1)) {
    fence = fenceAfter(fence, line);
  }
  if (fence !== undefined) {
    return /^\s*(?:`+|~+)\s*$/.test(last) ? lines.slice(0, -1).join("\n") : part;
  }
  if (BEGINS.test(last) || FENCE.test(last)) {
    return withoutHead(lines.slice(0, -1)).join("\n");
  }
  const kept = withoutHead(lines);
  return kept === lines ? [...lines.slice(0, -1), closed(last)].join("\n") : kept.join("\n");
}
