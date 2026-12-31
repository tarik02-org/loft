import type { ToolCall } from "@loft/domain/Thread";

import { changesOf } from "#/timeline/callTexts.ts";
import type { Call } from "#/timeline/callTexts.ts";
import type { Entry } from "#/timeline/entry.ts";
import type { ChangedFile } from "#/timeline/row.ts";
import { textIn } from "#/timeline/toolCalls.ts";

/** How many lines of one text are not in the other, each as often as it is there. */
function linesWithout(text: string, other: string): number {
  if (text === "") {
    return 0;
  }
  const left = new Map<string, number>();
  for (const line of other.split("\n")) {
    left.set(line, (left.get(line) ?? 0) + 1);
  }
  return text
    .replace(/\n$/, "")
    .split("\n")
    .filter((line) => {
      const count = left.get(line) ?? 0;
      left.set(line, count - 1);
      return count <= 0;
    }).length;
}

type Counted = Pick<ChangedFile, "added" | "removed">;
const counts = new WeakMap<ToolCall, Counted>();
/** What a call has put in and taken out, in lines. */
function countIn(content: Call): Counted {
  const known = counts.get(content.call);
  if (known !== undefined) {
    return known;
  }
  const changes = changesOf(content);
  const counted = {
    added: changes.reduce((sum, { before, after }) => sum + linesWithout(after, before), 0),
    removed: changes.reduce((sum, { before, after }) => sum + linesWithout(before, after), 0),
  };
  counts.set(content.call, counted);
  return counted;
}

/**
 * The files that calls among these have edited, each once and where it came first, with the lines that came and went by
 * these calls. What a command does to a file nobody knows.
 */
export function changedFiles(entries: ReadonlyArray<Entry>): ReadonlyArray<ChangedFile> {
  const files = new Map<string, ChangedFile>();
  for (const entry of entries) {
    if (entry._tag !== "Work" || entry.work.status !== "done" || entry.work.content._tag !== "Call") {
      continue;
    }
    const { content } = entry.work;
    const { name, arguments: given } = content.call;
    const path = name === "edit" || name === "write" ? textIn(content.call, "path") : undefined;
    if (path === undefined) {
      continue;
    }
    const at = typeof given["at"] === "string" ? given["at"] : undefined;
    const key = `${at ?? ""} ${path}`;
    const before = files.get(key) ?? { path, ...(at === undefined ? {} : { at }), added: 0, removed: 0 };
    const { added, removed } = countIn(content);
    files.set(key, { ...before, added: before.added + added, removed: before.removed + removed });
  }
  return [...files.values()];
}
