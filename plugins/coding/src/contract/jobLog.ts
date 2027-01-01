import * as Excerpt from "@loft/utils/Excerpt";

// What of a job's output is shown. It may have many megabytes, so it is read line by line, and only what has room is kept.

/** The sections that a runner still has once a job has failed. */
export const GITLAB_AFTERWARDS: ReadonlySet<string> = new Set([
  "after_script",
  "archive_cache_on_failure",
  "upload_artifacts_on_failure",
  "cleanup_file_variables",
]);

/** What a line means on its host. */
export interface LogLine {
  /** Without colors and marks of the host. */
  readonly text: string;
  /** Whether the host itself says here why the job has failed. None is, in a job that has not. */
  readonly isError: boolean;
  /** Whether it is of what a host still does once a job has failed. */
  readonly isAfterwards?: boolean;
}

export interface LogWanted {
  /** Keep terminal colors and section marks for the app. Agents get plain text. */
  readonly forDisplay?: boolean;
  /** Only lines with these words, and what is around them. */
  readonly text?: string | undefined;
  /** The line to begin at, from 1. */
  readonly from?: number | undefined;
  /** In characters. */
  readonly room: number;
}

interface Numbered {
  readonly at: number;
  readonly text: string;
}

/** What is shown: around the errors, the end, what was looked for, or what comes from a line on. */
export interface LogRead {
  readonly shows: "failure" | "end" | "found" | "from";
  /** How many lines the whole has. */
  readonly total: number;
  /** In their order, with gaps. */
  readonly lines: ReadonlyArray<Numbered>;
  /** How many lines were looked for and found, also those that had no room. */
  readonly found: number;
  /** The first of those that had no room. */
  readonly next: number | undefined;
}

/** So many lines around one with an error are shown, and around one that was looked for. */
const AROUND_ERROR = 20;
const AROUND_FOUND = 3;
/** Of the room: for what is around the errors, before the end of what failed, and for a single line. */
const FOR_ERRORS = 1 / 3;
const FOR_LINE = 1 / 10;

const sizeOf = ({ text }: Numbered): number => text.length + 1;

/** Keeps the last lines. */
const lastOf = (room: number) => {
  const lines: Array<Numbered> = [];
  let left = room;
  return {
    lines,
    add: (line: Numbered) => {
      lines.push(line);
      left -= sizeOf(line);
      while (left < 0) {
        const first = lines.shift();
        if (first === undefined) {
          break;
        }
        left += sizeOf(first);
      }
    },
  };
};

/** Keeps the first lines that are meant, with as many of those around them as have room. */
const firstOf = (room: number, around: number) => {
  const lines: Array<Numbered> = [];
  const before: Array<Numbered> = [];
  let left = room;
  let isFull = false;
  let after = 0;
  let found = 0;
  let next: number | undefined;
  return {
    add: (line: Numbered, isMeant: boolean) => {
      found += isMeant ? 1 : 0;
      if (isFull) {
        next ??= isMeant ? line.at : undefined;
        return;
      }
      before.push(line);
      if (!isMeant && after === 0) {
        if (before.length > around) {
          before.shift();
        }
        return;
      }
      after = isMeant ? around : after - 1;
      let size = before.reduce((sum, one) => sum + sizeOf(one), 0);
      while (size > left) {
        const first = before.shift();
        if (first === undefined) {
          break;
        }
        size -= sizeOf(first);
      }
      if (before.length === 0) {
        isFull = true;
        next = isMeant ? line.at : undefined;
        return;
      }
      left -= size;
      lines.push(...before.splice(0));
    },
    read: () => ({ lines, found, next }),
  };
};

/** The first errors, and of the rest as much as there is room for, from the last error back. */
const failureOf = (errors: ReadonlyArray<Numbered>, before: ReadonlyArray<Numbered>, room: number) => {
  const shown = new Map(errors.map((line) => [line.at, line]));
  let left = errors.reduce((rest, line) => rest - sizeOf(line), room);
  for (const line of before.toReversed()) {
    if (!shown.has(line.at)) {
      left -= sizeOf(line);
      if (left < 0) {
        break;
      }
      shown.set(line.at, line);
    }
  }
  return [...shown.values()].toSorted((one, other) => one.at - other.at);
};

/** Takes the output of a job as it comes, and says then what is shown of it. */
export const makeLogReader = ({ text, from, room, forDisplay }: LogWanted, meaning: (line: string) => LogLine) => {
  const words = text?.toLowerCase();
  const isAsked = words !== undefined || from !== undefined;
  const end = lastOf(room);
  const untilError = lastOf(room);
  const errors = firstOf(room * FOR_ERRORS, AROUND_ERROR);
  const asked = firstOf(room, words === undefined ? 0 : AROUND_FOUND);
  let failure: ReadonlyArray<Numbered> = [];
  let total = 0;
  let rest = "";

  const add = (raw: string) => {
    const meant = meaning(raw);
    total += 1;
    const limit = room * FOR_LINE;
    // Clipping before the last carriage return would show an obsolete progress update.
    const keepRaw = forDisplay && !(raw.length > limit && raw.includes("\r"));
    const line = { at: total, text: Excerpt.counted(keepRaw ? raw : meant.text, limit) };
    if (isAsked) {
      asked.add(line, total >= (from ?? 1) && (words === undefined || meant.text.toLowerCase().includes(words)));
      return;
    }
    end.add(line);
    if (meant.isAfterwards !== true) {
      untilError.add(line);
      errors.add(line, meant.isError);
    }
    if (meant.isError) {
      failure = [...untilError.lines];
    }
  };

  return {
    push: (chunk: string) => {
      const [first = "", ...others] = chunk.split("\n");
      rest += first;
      for (const line of others) {
        add(rest);
        rest = line;
      }
    },
    read: (): LogRead => {
      if (rest !== "") {
        add(rest);
        rest = "";
      }
      if (isAsked) {
        return { shows: words === undefined ? "from" : "found", total, ...asked.read() };
      }
      const isFailure = failure.length > 0 && end.lines.length < total;
      return {
        shows: isFailure ? "failure" : "end",
        total,
        lines: isFailure ? failureOf(errors.read().lines, failure, room) : end.lines,
        found: 0,
        next: undefined,
      };
    },
  };
};

/** What is shown, in pieces without a gap. */
export const piecesOf = ({ lines }: Pick<LogRead, "lines">) => {
  const pieces: Array<{ readonly from: number; to: number; text: string }> = [];
  for (const { at, text } of lines) {
    const last = pieces.at(-1);
    if (last?.to === at - 1) {
      last.to = at;
      last.text += `\n${text}`;
    } else {
      pieces.push({ from: at, to: at, text });
    }
  }
  return pieces;
};
