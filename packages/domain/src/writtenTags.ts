/** What stands outside of the tags, or inside of one. Both without the space around it. */
interface Part {
  readonly text: string;
  /** Where it begins in the whole. */
  readonly start: number;
}
export type WrittenPart =
  | (Part & { readonly _tag: "Words" })
  | (Omit<Part, "text"> & {
      readonly _tag: "Tag";
      readonly name: string;
      /** Only those that are there. What a missing one means is for each tag to say. */
      readonly attributes: ReadonlyMap<string, string>;
      readonly inside: string;
      /** Its end is there. Not while it is still being written, or if the agent forgot it. */
      readonly isClosed: boolean;
    });

const ATTRIBUTE = String.raw`\s+([a-zA-Z][\w-]*)\s*=\s*(?:"([^"\n]*)"|'([^'\n]*)'|([^\s"'<>=\x60/]+))`;
const ENTITIES: Readonly<Record<string, string>> = { amp: "&", quot: '"', lt: "<", gt: ">" };
const plain = (value: string): string =>
  value.replaceAll(/&(amp|quot|lt|gt);/g, (whole, name: string) => ENTITIES[name] ?? whole);

/** Of a tag, from what stands in it behind its name. */
export const attributesIn = (said: string): ReadonlyMap<string, string> =>
  new Map(
    Array.from(said.matchAll(new RegExp(ATTRIBUTE, "g")), ([, name = "", ...values]) => [
      name,
      // Only the group that matched has words.
      plain(values.join("")),
    ]),
  );

/** What begins at a `<`. */
type Found =
  | {
      readonly _tag: "Opens";
      readonly name: string;
      readonly said: string;
      readonly isEmpty: boolean;
      readonly length: number;
    }
  | { readonly _tag: "Closes"; readonly name: string; readonly length: number }
  /** Nobody can say yet. */
  | { readonly _tag: "Unfinished" };

const finder = (names: ReadonlyArray<string>) => {
  const any = names.join("|");
  const opens = new RegExp(`^<(${any})((?:${ATTRIBUTE.replaceAll(/\((?!\?)/g, "(?:")})*)\\s*(/?)>`);
  const closes = new RegExp(`^</(${any})\\s*>`);
  /** Up to the end of the text, with a value that may still go on. */
  const goesOn = new RegExp(`^</?(?:${any})(?:[\\s/](?:[^"'<>\\n]|"[^"\\n]*"|'[^'\\n]*')*(?:"[^"\\n]*|'[^'\\n]*)?)?$`);
  return (rest: string, isWhole: boolean): Found | undefined => {
    const [tag, name = "", said = "", end] = opens.exec(rest) ?? [];
    if (tag !== undefined) {
      return { _tag: "Opens", name, said, isEmpty: end === "/", length: tag.length };
    }
    const [closing, closed = ""] = closes.exec(rest) ?? [];
    if (closing !== undefined) {
      return { _tag: "Closes", name: closed, length: closing.length };
    }
    return !isWhole &&
      (goesOn.test(rest) || names.some((one) => `<${one}`.startsWith(rest) || `</${one}`.startsWith(rest)))
      ? { _tag: "Unfinished" }
      : undefined;
  };
};

const FENCE = /^ {0,3}(`{3,}|~{3,})[^\n]*(?:\n|$)/;
/** Where the tag ends that is open, in a block that is not closed. One that begins in the block ends there first. */
function endInBlock(block: string, open: string, isWhole: boolean): number | undefined {
  const find = finder([open]);
  let inner = 0;
  for (const { index } of block.matchAll(/</g)) {
    const found = find(block.slice(index), isWhole);
    if (found?._tag === "Unfinished" || (found?._tag === "Closes" && inner === 0)) {
      return index;
    }
    inner += found?._tag === "Closes" ? -1 : found?._tag === "Opens" && !found.isEmpty ? 1 : 0;
  }
  return undefined;
}

/**
 * Where a block of code ends that begins here: behind its last fence, or right before the end of the tag that is `open`
 * if that stands behind the fence. One that is not closed ends with that tag, or with the text. It `mayGoOn` where only
 * more of the text will say so.
 */
function blockAt(text: string, at: number, open: string | undefined, isWhole: boolean) {
  const [opening, marker = ""] = FENCE.exec(text.slice(at)) ?? [];
  // One of backticks has none behind it, or it is code within a line.
  if (opening === undefined || (marker.startsWith("`") && opening.trim().slice(marker.length).includes("`"))) {
    return undefined;
  }
  const fence = `^ {0,3}${marker.slice(0, 1)}{${marker.length},}[ \\t]*`;
  const closes = new RegExp(`${fence}$`);
  const endsTag = open === undefined ? undefined : new RegExp(`${fence}(?=</${open}\\s*>)`);
  // No block begins so: it is the end of one whose code has fences too.
  const stray = isWhole || opening.endsWith("\n") ? endsTag?.exec(opening)?.[0].length : undefined;
  if (stray !== undefined) {
    return { end: at + stray };
  }
  let from = at + opening.length;
  while (from < text.length) {
    const next = text.indexOf("\n", from);
    const line = text.slice(from, next === -1 ? text.length : next);
    const last = endsTag?.exec(line)?.[0].length;
    if (last !== undefined) {
      return { end: from + last };
    }
    from = next === -1 ? text.length : next + 1;
    if (closes.test(line)) {
      return { end: from };
    }
  }
  const end = open === undefined ? undefined : endInBlock(text.slice(at), open, isWhole);
  return end === undefined ? { end: text.length } : { end: at + end, mayGoOn: !isWhole };
}
const QUOTED = /^ {0,3}>[^\n]*(?:\n|$)/;

/** Where code within a line ends that begins here. What is not closed within its paragraph is none. */
function codeAt(text: string, at: number) {
  const ticks = /^`+/.exec(text.slice(at))?.[0].length ?? 1;
  const inside = at + ticks;
  const blank = text.slice(inside).search(/\n[ \t]*\n/);
  const paragraph = blank === -1 ? text.length : inside + blank;
  for (const { 0: found, index } of text.slice(inside, paragraph).matchAll(/`+/g)) {
    if (found.length === ticks) {
      return { inside, end: inside + index + ticks };
    }
  }
  return { inside, end: undefined, mayEnd: blank === -1 };
}

interface Looking {
  readonly isWhole: boolean;
  /** Whether they stand in a line, and not around text of their own. */
  readonly isInline: boolean;
}
/** The tags of these names, and up to where the text is sure: behind that there may be one that is not finished. */
function tagsIn(text: string, names: ReadonlyArray<string>, { isWhole, isInline }: Looking) {
  const find = finder(names);
  const tags: Array<Exclude<Found, { readonly _tag: "Unfinished" }> & { readonly at: number }> = [];
  let open: string | undefined;
  let at = 0;
  let isLineStart = true;
  /** Code may end behind here, in which no tag would be one. */
  let mayBeCode = false;
  while (at < text.length) {
    if (isLineStart) {
      const block = blockAt(text, at, open, isWhole);
      const quoted = block === undefined ? QUOTED.exec(text.slice(at))?.[0].length : undefined;
      if (block !== undefined || quoted !== undefined) {
        at = block?.end ?? at + (quoted ?? 0);
        if (block?.mayGoOn === true) {
          break;
        }
        continue;
      }
    }
    const sign = text[at];
    isLineStart = sign === "\n";
    if (sign === "\\") {
      at += 2;
      continue;
    }
    if (sign === "`") {
      const { inside, end, mayEnd = false } = codeAt(text, at);
      mayBeCode ||= !isWhole && end === undefined && mayEnd;
      at = end ?? inside;
      continue;
    }
    const found = sign === "<" ? find(text.slice(at), isWhole) : undefined;
    if (found === undefined || (found._tag === "Closes" && found.name !== open)) {
      at += 1;
      continue;
    }
    if (found._tag === "Unfinished" || mayBeCode) {
      break;
    }
    tags.push({ ...found, at });
    at += found.length;
    isLineStart = !isInline;
    open = found._tag === "Opens" && !found.isEmpty ? found.name : undefined;
  }
  return { tags, end: Math.min(at, text.length) };
}

/**
 * Takes a text that an agent wrote apart by the tags of these names, which `messageTags.ts` lists. All others stay words,
 * and so does what stands in code, in a quotation or behind a backslash. They do not stand in each other: one ends where
 * it is closed, where the next one begins, or with the text.
 *
 * While more is written, `isWhole` is false: what may still become a tag is not there yet, so a part only ever grows.
 */
export function writtenParts(
  text: string,
  names: ReadonlyArray<string>,
  { isWhole = true }: { readonly isWhole?: boolean } = {},
): ReadonlyArray<WrittenPart> {
  const { tags, end } = tagsIn(text, names, { isWhole, isInline: false });
  const all: Array<WrittenPart> = [];
  let open: { readonly name: string; readonly attributes: ReadonlyMap<string, string> } | undefined;
  let from = 0;
  /** Ends the part that goes on. */
  const cut = (until: number, isClosed: boolean) => {
    const raw = text.slice(from, until);
    const said = raw.trim();
    const start = from + (said === "" ? 0 : raw.length - raw.trimStart().length);
    if (open !== undefined) {
      all.push({ _tag: "Tag", ...open, inside: said, start, isClosed });
    } else if (said !== "") {
      all.push({ _tag: "Words", text: said, start });
    }
    open = undefined;
  };
  for (const tag of tags) {
    cut(tag.at, tag._tag === "Closes");
    from = tag.at + tag.length;
    if (tag._tag === "Opens") {
      open = { name: tag.name, attributes: attributesIn(tag.said) };
      if (tag.isEmpty) {
        cut(from, true);
      }
    }
  }
  cut(end, false);
  return all;
}

/** The text with something else in the place of each tag of this name, which has nothing in it. See `writtenParts`. */
export function replaceTags(
  text: string,
  name: string,
  write: (attributes: ReadonlyMap<string, string>) => string,
  { isWhole = true }: { readonly isWhole?: boolean } = {},
): string {
  const { tags, end } = tagsIn(text, [name], { isWhole, isInline: true });
  let all = "";
  let from = 0;
  for (const tag of tags) {
    all += text.slice(from, tag.at) + (tag._tag === "Opens" ? write(attributesIn(tag.said)) : "");
    from = tag.at + tag.length;
  }
  return all + text.slice(from, end);
}

/** The text with something else in the place of tags of these names and what they stand around. Without that one stays. */
export function replaceWritten(
  text: string,
  names: ReadonlyArray<string>,
  write: (attributes: ReadonlyMap<string, string>, inside: string) => string | undefined,
): string {
  const { tags } = tagsIn(text, names, { isWhole: true, isInline: false });
  let all = "";
  let from = 0;
  for (const [index, tag] of tags.entries()) {
    if (tag._tag === "Closes") {
      continue;
    }
    const begins = tag.at + tag.length;
    const next = tag.isEmpty ? undefined : tags[index + 1];
    const ends = tag.isEmpty ? begins : (next?.at ?? text.length);
    const written = write(attributesIn(tag.said), text.slice(begins, ends).trim());

    if (written !== undefined) {
      all += text.slice(from, tag.at) + written;
      from = ends + (next?._tag === "Closes" ? next.length : 0);
    }
  }
  return all + text.slice(from);
}
