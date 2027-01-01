import * as Bytes from "effect/Bytes";

import WITH_END_MARK from "./withEndMark.sh" with { type: "text" };

/**
 * Pi's daemon stops reading what a program printed 100 ms after the program ended, whether or not its reader had its turn
 * by then. On a busy machine that loses all of it, and nothing tells. So a program is run by a shell that says at the end
 * how it ended, and then stays: whoever has read that has read everything before it, and does not wait for the shell.
 */

/** Terminals do not show it, should it ever get to one. The nonce keeps it apart from all that a program prints. */
const markOf = (nonce: string) => `\u001B]loft-end;${nonce};`;

/** Runs the program so that `makeEndFinder` with the same nonce tells its end. For systems with a POSIX shell. */
export const withEndMark = (
  nonce: string,
  argv: ReadonlyArray<string>,
  reportExecFailure = false,
): ReadonlyArray<string> => [
  "sh",
  "-c",
  WITH_END_MARK,
  "sh",
  markOf(nonce),
  reportExecFailure ? "exec" : "exit",
  ...argv,
];

const BEL = 0x07;

/**
 * Takes the mark out of what a program prints, and ignores what comes after it. What may be the beginning of the mark is
 * held back until more comes. `offset` is that of the first byte in all that was printed.
 */
export const makeEndFinder = (
  nonce: string,
  on: {
    readonly output: (bytes: Uint8Array, offset: number) => void;
    readonly end: (exitCode: number, failedToExec: boolean) => void;
  },
) => {
  const mark = new TextEncoder().encode(markOf(nonce));
  const [first = 0] = mark;
  let held = new Uint8Array();
  let isOver = false;

  /** Where the mark is, or may begin; the length if nowhere. */
  const findIn = (bytes: Uint8Array): number => {
    let at = bytes.indexOf(first);
    while (at !== -1 && !bytes.subarray(at, at + mark.length).every((byte, index) => byte === mark[index])) {
      at = bytes.indexOf(first, at + 1);
    }
    return at === -1 ? bytes.length : at;
  };

  return (bytes: Uint8Array, offset: number): void => {
    if (isOver) {
      return;
    }
    const start = offset - held.length;
    const all = Bytes.concat([held, bytes]);
    const at = findIn(all);
    if (at > 0) {
      on.output(all.subarray(0, at), start);
    }
    held = all.slice(at);
    const end = held.indexOf(BEL, mark.length);
    if (end !== -1) {
      isOver = true;
      const status = new TextDecoder().decode(held.subarray(mark.length, end));
      on.end(Number(status), status.startsWith("+"));
    }
  };
};

/** Windows may have no POSIX shell to run it. */
export const canMark = (os: string) => os !== "windows";
