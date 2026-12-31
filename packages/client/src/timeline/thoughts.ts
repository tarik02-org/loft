// What of a thought is seen while it goes on. It is asked with each piece that comes, so only its end is looked at.

/** So many of its lines are there. As each takes one row or more, that is as much as there is room for. */
export const LINES = 4;

export interface ThoughtLine {
  /** Where it begins in the thought. It stays while more comes. */
  readonly at: number;
  readonly text: string;
}

/** One among those of several thoughts, by a name that stays. */
export interface NamedLine extends ThoughtLine {
  readonly name: string;
}

/** The last lines that have something in them. */
export function lastLines(thought: string): ReadonlyArray<ThoughtLine> {
  const lines: Array<ThoughtLine> = [];
  let end = thought.length;
  while (lines.length < LINES && end > 0) {
    const at = thought.lastIndexOf("\n", end - 1) + 1;
    const text = thought.slice(at, end);
    if (text.replaceAll(/[*`#]/g, "").trim() !== "") {
      lines.push({ at, text });
    }
    end = at - 1;
  }
  return lines.toReversed();
}

export interface ThoughtPart {
  readonly text: string;
  readonly isBold: boolean;
}

const TITLE = /^\s*#{1,6}\s+/;
/** Also one whose end is not there yet. */
const BOLD = /\*\*([^*]+)(?:\*\*|\*?$)/;
const withoutMarks = (text: string) => text.replaceAll(/\*\*|`/g, "");

/** A line without the marks of Markdown, of which only bold is drawn. */
export function partsOfLine(line: string): ReadonlyArray<ThoughtPart> {
  if (TITLE.test(line)) {
    return [{ text: withoutMarks(line.replace(TITLE, "")), isBold: true }];
  }
  return line.split(BOLD).flatMap((text, index) => {
    const shown = withoutMarks(text);
    return shown === "" ? [] : [{ text: shown, isBold: index % 2 === 1 }];
  });
}

/**
 * The last lines of thoughts that come one after another. With `goesOn` a new one is under what is there of those before
 * it, so there are never fewer.
 */
export function makeLastLines(goesOn: boolean) {
  let thought = "";
  let count = 0;
  let before: ReadonlyArray<NamedLine> = [];
  const lines = () =>
    [...before, ...lastLines(thought).map(({ at, text }) => ({ at, text, name: `${count}:${at}` }))].slice(-LINES);
  return (now: string): ReadonlyArray<NamedLine> => {
    // Of one that is stored there may be only the beginning here.
    if (now.startsWith(thought)) {
      thought = now;
    } else if (!thought.startsWith(now)) {
      before = goesOn ? lines() : [];
      count += 1;
      thought = now;
    }
    return lines();
  };
}
