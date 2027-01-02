import ansiRegex from "ansi-regex";

import * as Excerpt from "./Excerpt.ts";

// oxlint-disable-next-line no-control-regex -- they are what this removes
const CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const ESCAPES = ansiRegex();
const ANSI = new RegExp(`${ESCAPES.source}|${CONTROLS.source}`, "g");
// oxlint-disable-next-line no-control-regex -- only numeric SGR parameters, not the escape or any printed text
const SGR = /^(?:\x1b\[|\x9b)([\d;]{0,64})m$/;

type Change = readonly [at: number, parameters: string];
/** Keep even a program that colors every letter from filling the history with styles. */
const MOST_CHANGES = 4096;

/** A carriage return starts the line over, as progress bars do. */
function settle(line: string, changes: Change[], start: number, mode: "terminal" | "pipe" = "terminal") {
  const first = changes.length;
  let removed = 0;
  const stripped = line.replace(mode === "pipe" ? ESCAPES : ANSI, (code: string, index: number) => {
    const parameters = SGR.exec(code)?.[1];
    if (parameters !== undefined) {
      changes.push([start + index - removed, parameters]);
    }
    removed += code.length;
    return "";
  });
  if (mode === "pipe") {
    return stripped;
  }
  const written = stripped.replace(/\r+$/, "");
  const skip = written.lastIndexOf("\r") + 1;
  if (skip > 0) {
    for (let i = first; i < changes.length; i++) {
      const change = changes[i];
      if (change) {
        changes[i] = [Math.max(start, change[0] - skip), change[1]];
      }
    }
  }
  return written.slice(skip);
}

export const settledLine = (line: string): string => settle(line, [], 0);

/**
 * Turns a terminal's output into the text a person would read, for a model: no colors, no progress bar's every step.
 * `push` answers the lines that are complete, `end` the rest. `unfinished` is what that would be now: a question stands
 * there for as long as nobody answers it.
 */
export function make(clean: (line: string) => string = (line) => line, mode: "terminal" | "pipe" = "terminal") {
  const changes: Change[] = [];
  let length = 0;
  const take = (line: string, newline: string) => {
    const before = changes.length;
    const written = settle(line, changes, length, mode);
    const shown = clean(written);
    if (shown !== written) {
      changes.length = before;
    }
    if (changes.length > MOST_CHANGES * 2) {
      changes.splice(0, changes.length - MOST_CHANGES);
    }
    length += shown.length + newline.length;
    return shown + newline;
  };

  const decoder = new TextDecoder();
  let rest = "";
  return {
    push: (bytes: Uint8Array): string => {
      const lines = (rest + decoder.decode(bytes, { stream: true })).split("\n");
      rest = lines.pop() ?? "";
      return lines.map((line) => take(line, "\n")).join("");
    },
    /** Styles before a clipped tail are still in effect at its start. */
    colors: (from = 0) => {
      const current = rest === "" ? changes : changes.slice(-MOST_CHANGES);
      if (rest !== "") {
        settle(rest, current, length, mode);
      }
      const sgr = current.slice(-MOST_CHANGES).map(([at, code]): Change => [Math.max(0, at - from), code]);
      return sgr.length === 0 ? {} : { sgr };
    },
    unfinished: (): string => settle(rest, [], 0, mode),
    end: (): string => {
      const last = take(rest + decoder.decode(), "");
      rest = "";
      return last;
    },
  };
}

/** Keeps the end of a text that comes in parts, and how long all of it was: what `tail` tells of. */
export function keepEnd(longest: number) {
  let text = "";
  let length = 0;
  return {
    push: (more: string): void => {
      text = Excerpt.clipEnd(text + more, longest);
      length += more.length;
    },
    read: () => ({ text, length }),
  };
}

const USUAL = { characters: 48_000, lines: 2000 };

/**
 * The end of a long text, which is where commands say how they went. It says how much that is, of a text whose beginning
 * may be gone already, and how to get the `rest`.
 */
export function tail(text: string, rest = "", most: Partial<typeof USUAL> & { readonly of?: number } = {}): string {
  const { characters, lines, of: all = text.length } = { ...USUAL, ...most };
  const kept = Excerpt.clipEnd(text, characters);
  const end = Number.isFinite(lines) ? kept.split("\n").slice(-lines).join("\n") : kept;
  return end.length === all
    ? text
    : `[Only the end is shown: ${end.length} of ${all} characters${rest === "" ? "" : `. ${rest}`}]\n${end}`;
}
