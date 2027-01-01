import * as JsonText from "@loft/utils/JsonText";
import * as PercentCode from "@loft/utils/PercentCode";
import * as Base64 from "effect/encoding/Base64";
import * as Hex from "effect/encoding/Hex";

export interface Chunk {
  readonly bytes: Uint8Array;
  /** Of its first byte in all that was printed. */
  readonly offset: number;
}

/** Shorter ones are left alone: hiding every `ab` would spoil what is printed, and say what the value is. */
const SHORTEST = 4;
/** How much of a value's beginning is hidden when the output ends there, as when a command is killed while it prints. */
const SHORTEST_CUT = 8;
/** An escape sequence without an end is not waited for longer than this. */
const LONGEST_ESCAPE = 4096;

const encoder = new TextEncoder();
/** One character for each byte, so that places in the text are places in the output. */
const latin1 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("latin1");
const inBytes = (text: string) => latin1(encoder.encode(text));

/**
 * What base64 makes of a value wherever it is in a longer text, as in `user:password`: three ways, by where in a group
 * of three bytes it starts. The characters it shares with what is around it are left out.
 */
const base64Of = (bytes: Uint8Array): ReadonlyArray<string> =>
  [0, 1, 2].flatMap((before) => {
    const all = new Uint8Array(before + bytes.length);
    all.set(bytes, before);
    const text = Base64.encode(all).slice(before === 0 ? 0 : before + 1, Math.floor((all.length * 8) / 6));
    return [text, text.replaceAll("+", "-").replaceAll("/", "_")];
  });

const urlEncodingsOf = (value: string): ReadonlyArray<string> => {
  return [PercentCode.encode(value), PercentCode.encodeStrict(value)].flatMap((text) =>
    [text, text.replaceAll("%2F", "/"), text.replaceAll("%20", "+")].flatMap((one) => [
      one,
      one.replace(/%../g, (code) => code.toLowerCase()),
    ]),
  );
};

/** The texts that give a value away. */
const spellingsOf = (value: string): ReadonlyArray<string> => {
  const bytes = encoder.encode(value);
  const lines = value.split(/\r?\n/);
  return [
    ...[value, value.trim(), JsonText.of(value).slice(1, -1), ...urlEncodingsOf(value)].map(inBytes),
    // `head` shows a part of a value that has several lines, such as a certificate's key.
    ...(lines.length > 1 ? lines.filter((line) => line.length >= SHORTEST_CUT).map(inBytes) : []),
    ...base64Of(bytes),
    Hex.encode(bytes),
    Hex.encode(bytes).toUpperCase(),
  ];
};

/**
 * Escape sequences: CSI, OSC up to its end, and the short ones. Not by a library: here each character is a byte, and what
 * begins a sequence in 8 bits for those is a part of a letter, such as the second byte of `Л`.
 */
const ESCAPE =
  // oxlint-disable-next-line no-control-regex -- it is what this looks for
  /\u001B(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001B]*(?:\u0007|\u001B\\)|[PX^_][^\u001B]*\u001B\\|[ -/]*[0-~])/;
/** An escape sequence that has not ended yet. */
// oxlint-disable-next-line no-control-regex -- it is what this looks for
const OPEN_ESCAPE = /\u001B(?:\[[0-?]*[ -/]*|\][^\u0007\u001B]*\u001B?|[PX^_][^\u001B]*\u001B?|[ -/]*)$/;
// Breaks of lines too: `base64` puts them into what it prints.
// oxlint-disable-next-line no-control-regex -- it is what this looks for
const CONTROLS = /[\u0000-\u001F\u007F]/g;
const SKIPPED = new RegExp(`${ESCAPE.source}|${CONTROLS.source}`, "g");

interface View {
  readonly text: string;
  /** Where in the output each character is. */
  readonly at: (index: number) => number;
}

/** The output as a reader sees it: colors and breaks of lines inside a value do not hide it from us. */
const plainView = (raw: string, end: number): View => {
  const places: number[] = [];
  let text = "";
  let from = 0;
  const take = (to: number) => {
    text += raw.slice(from, to);
    for (let place = from; place < to; place += 1) {
      places.push(place);
    }
  };
  for (const { 0: found, index } of raw.slice(0, end).matchAll(SKIPPED)) {
    take(index);
    from = index + found.length;
  }
  take(end);
  return { text, at: (index) => places[index] ?? end };
};

/** How much of the text's end may be the beginning of a spelling. */
const openEnd = (text: string, spellings: ReadonlyArray<string>): number => {
  const last = text.at(-1);
  let longest = 0;
  for (const spelling of spellings) {
    for (let length = Math.min(spelling.length - 1, text.length); length > longest; length -= 1) {
      if (spelling[length - 1] === last && text.endsWith(spelling.slice(0, length))) {
        longest = length;
      }
    }
  }
  return longest;
};

const STAR = "*".charCodeAt(0);
const isControl = (code: number) => code < 0x20 || code === 0x7f;

/** What gives secrets away. */
interface Spellings {
  readonly raw: ReadonlyArray<string>;
  /** Those of a value with breaks of lines, as they are found where breaks are skipped. */
  readonly flat: ReadonlyArray<string>;
}
const isLong = (text: string) => text.length >= SHORTEST;
const spelled = (values: ReadonlyArray<string>, { raw: before }: Pick<Spellings, "raw"> = { raw: [] }): Spellings => {
  const raw = [...new Set([...before, ...values.flatMap(spellingsOf).filter(isLong)])];
  return { raw, flat: [...new Set(raw.map((text) => text.replace(CONTROLS, "")))].filter(isLong) };
};

/** What came and is not handed out yet. */
interface Held {
  readonly text: string;
  /** Which of its characters are of a value. It may be shorter than the text. */
  readonly hidden: ReadonlyArray<boolean>;
  /** Of its first byte in all that was printed. */
  readonly offset: number;
}
type Given = readonly [rest: Held, chunks: ReadonlyArray<Chunk>];

/** What of it is of a value, from where on it may be the beginning of one, and how much of one that is. */
const scan = ({ text: held, hidden }: Held, { raw, flat }: Spellings) => {
  const cover = [...hidden];
  const escape = OPEN_ESCAPE.exec(held.slice(-LONGEST_ESCAPE));
  const end = escape === null ? held.length : Math.max(0, held.length - LONGEST_ESCAPE) + escape.index;
  let open = end;
  let cut = 0;
  const views: ReadonlyArray<readonly [View, ReadonlyArray<string>]> = [
    [{ text: held, at: (index) => index }, raw],
    [plainView(held, end), flat],
  ];
  for (const [{ text, at }, looked] of views) {
    for (const spelling of looked) {
      for (let index = text.indexOf(spelling); index !== -1; index = text.indexOf(spelling, index + 1)) {
        for (let place = index; place < index + spelling.length; place += 1) {
          cover[at(place)] = true;
        }
      }
    }
    const length = openEnd(text, looked);
    if (length > 0) {
      open = Math.min(open, at(text.length - length));
      cut = Math.max(cut, length);
    }
  }
  return { cover, open, cut };
};

/** Hands out the first so many characters, with stars for those that are covered. */
const give = ({ text, offset }: Held, cover: ReadonlyArray<boolean>, until: number): Given => {
  const bytes = Uint8Array.from(text.slice(0, until), (character, index) => {
    const code = character.charCodeAt(0);
    return cover[index] === true && !isControl(code) ? STAR : code;
  });
  return [
    { text: text.slice(until), hidden: cover.slice(until), offset: offset + until },
    until === 0 ? [] : [{ bytes, offset }],
  ];
};

/** Hands out all of it, as nothing more comes that belongs to it. */
const giveAll = (held: Held, spellings: Spellings): Given => {
  const { cover, open, cut } = scan(held, spellings);
  const isCut = cut >= SHORTEST_CUT;
  return give(
    held,
    Array.from({ length: held.text.length }, (_, index) => cover[index] === true || (isCut && index >= open)),
    held.text.length,
  );
};

/** Hands out what is certain once this has come too. */
const giveKnown = (before: Held, spellings: Spellings, { bytes, offset }: Chunk): Given => {
  // The environment forgot what came in between.
  const hasGap = before.text !== "" && offset !== before.offset + before.text.length;
  const [{ text, hidden, offset: from }, chunks] = hasGap ? giveAll(before, spellings) : ([before, []] as const);
  const held =
    text === "" ? { text: latin1(bytes), hidden: [], offset } : { text: text + latin1(bytes), hidden, offset: from };
  const { cover, open } = scan(held, spellings);
  const [rest, more] = give(held, cover, open);
  return [rest, [...chunks, ...more]];
};

/** A live peer may wait for a reply. Cover even a possible prefix now and remember it for the next chunk. */
export const makeLiveMask = (values: ReadonlyArray<string>) => {
  const spellings = spelled(values);
  let prefix = "";
  return (bytes: Uint8Array) => {
    const text = prefix + latin1(bytes);
    const { open, cover } = scan({ text, hidden: [], offset: 0 }, spellings);
    const start = prefix.length;
    // A possible prefix followed by an unbounded run of control characters must not grow forever.
    if (text.length - open > 65536) {
      return undefined;
    }
    prefix = text.slice(open);
    return bytes.map((byte, i) => (!isControl(byte) && (i + start >= open || cover[i + start]) ? STAR : byte));
  };
};

/**
 * Hides values in what a terminal prints, before anyone keeps or sees it: every byte of one becomes a `*`, so offsets
 * stay those of the environment. What may be the beginning of a value is held back until more comes; it was not handed out,
 * so whoever goes on after a restart reads it again from there.
 */
export function makeMask(values: ReadonlyArray<string>) {
  let spellings = spelled(values);
  let held: Held = { text: "", hidden: [], offset: 0 };
  const after = ([rest, chunks]: Given): ReadonlyArray<Chunk> => {
    held = rest;
    return chunks;
  };
  return {
    /** Hides these too in all that comes from now on. */
    hide: (more: ReadonlyArray<string>) => {
      spellings = spelled(more, spellings);
    },
    push: (chunk: Chunk) => after(giveKnown(held, spellings, chunk)),
    end: () => after(giveAll(held, spellings)),
  };
}

/** The same for texts that are all there. */
export const makeTextMask = (values: ReadonlyArray<string>) => {
  const spellings = spelled(values);
  return (text: string): string => maskWith(spellings, text);
};
export const maskText = (values: ReadonlyArray<string>, text: string): string => makeTextMask(values)(text);

function maskWith(spellings: Spellings, text: string): string {
  const [rest, known] = giveKnown({ text: "", hidden: [], offset: 0 }, spellings, {
    bytes: encoder.encode(text),
    offset: 0,
  });
  const chunks = [...known, ...giveAll(rest, spellings)[1]];
  const decoder = new TextDecoder();
  return chunks.map(({ bytes }) => decoder.decode(bytes, { stream: true })).join("") + decoder.decode();
}
