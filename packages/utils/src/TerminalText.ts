import stripAnsi from "strip-ansi";

import * as Excerpt from "./Excerpt.ts";

// oxlint-disable-next-line no-control-regex -- they are what this removes
const CONTROLS = /[\u0000-\u0008\u000B-\u001F\u007F]/g;

/** What is left on a line: a carriage return starts it over, as progress bars do. */
export const settledLine = (line: string): string => {
  const written = stripAnsi(line).replace(/\r+$/, "");
  return written.slice(written.lastIndexOf("\r") + 1).replaceAll(CONTROLS, "");
};

/**
 * Turns a terminal's output into the text a person would read, for a model: no colors, no progress bar's every step.
 * `push` answers the lines that are complete, `end` the rest. `unfinished` is what that would be now: a question stands
 * there for as long as nobody answers it.
 */
export function make() {
  const decoder = new TextDecoder();
  let rest = "";
  return {
    push: (bytes: Uint8Array): string => {
      const lines = (rest + decoder.decode(bytes, { stream: true })).split("\n");
      rest = lines.pop() ?? "";
      return lines.map((line) => `${settledLine(line)}\n`).join("");
    },
    unfinished: (): string => settledLine(rest),
    end: (): string => {
      const last = settledLine(rest + decoder.decode());
      rest = "";
      return last;
    },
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
