import { ansiReader } from "@loft/ui/ansi";
import type { Run } from "@loft/ui/ansi";

import { GITLAB_AFTERWARDS } from "../contract/jobLog.ts";

export interface LogRow {
  readonly at: number;
  readonly time: string | undefined;
  readonly kind: "error" | "warning" | "notice" | "command" | "failure" | "plain";
  readonly text: string;
  readonly runs: ReadonlyArray<Run>;
  readonly children?: Array<LogRow>;
  open?: boolean;
}

interface Group {
  readonly id: string;
  readonly row: LogRow;
  readonly parent: Group | undefined;
}

function reveal(group: Group | undefined) {
  while (group && !group.row.open) {
    group.row.open = true;
    group = group.parent;
  }
}

const TIME = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z) /;
const SECTION = /^section_(start|end):\d+:([\w.-]+)(?:\[[^\r]*?\])?(?:\r|$)/;
const MARK = /^(?:##\[(group|endgroup|error|warning|notice)\]|\[(command)\])/;
const FAILURE = /^\s*(?:FAIL(?:ED)?\b|ERROR\b|Error:|fatal:)/;

export function logLines(log: string, failed: boolean) {
  const rows: Array<LogRow> = [];
  const stack: Array<Group> = [];
  let last: Group | undefined;
  let read = ansiReader();

  for (const [at, line] of log.split("\n").entries()) {
    // Excerpts around separate errors need not share a group or a terminal style.
    if (line === "…") {
      stack.length = 0;
      read = ansiReader();
    }

    const { text: written, runs } = read(line);
    const stamp = TIME.exec(written);
    const time = stamp && Number.isFinite(Date.parse(stamp[1] ?? "")) ? stamp[1] : undefined;
    let text = time ? written.slice(time.length + 1).replace(/^[\da-f]{2}[OE][ +]/, "") : written;

    let group: string | undefined;
    let section = SECTION.exec(text);
    while (section) {
      text = text.slice(section[0].length);
      if (section[1] === "start") {
        group = section[2];
      } else {
        const index = stack.findLastIndex((item) => item.id === section?.[2]);
        if (index >= 0) {
          stack.length = index;
        }
      }
      section = SECTION.exec(text);
    }

    const mark = MARK.exec(text);
    const label = mark?.[1] ?? mark?.[2];
    if (label === "endgroup") {
      stack.pop();
      continue;
    }
    if (label === "group") {
      group = "group";
    }
    text = text.slice(mark?.[0].length ?? 0).replace(/\r+$/, "");
    text = text.slice(text.lastIndexOf("\r") + 1);
    if (!text && !group && written.includes("section_end:")) {
      continue;
    }

    const offset = written.replace(/\r+$/, "").length - text.length;
    const visible = runs.flatMap((run) => {
      const part = run.text.slice(Math.max(0, offset - run.at)).replace(/\r+$/, "");
      return part ? [{ ...run, text: part }] : [];
    });

    const kind =
      label === "error" || label === "warning" || label === "notice" || label === "command"
        ? label
        : FAILURE.test(text)
          ? "failure"
          : "plain";
    const row: LogRow = {
      at,
      time,
      kind,
      text: text || group || "",
      runs: visible,
      ...(group ? { children: [], open: false } : {}),
    };

    const parent = stack.at(-1);
    (parent?.row.children ?? rows).push(row);
    if (group) {
      const current = { id: group, row, parent };
      stack.push(current);
      if (!GITLAB_AFTERWARDS.has(group)) {
        last = current;
      }
    }
    if (kind === "error" || kind === "failure") {
      reveal(parent ?? (failed ? last : undefined));
    }
  }

  if (failed) {
    reveal(last);
  }
  return rows;
}
