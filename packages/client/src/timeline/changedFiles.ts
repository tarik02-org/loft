import { editLinesOf } from "@loft/domain/Thread";
import type { ToolCall } from "@loft/domain/Thread";

import type { Call } from "#/timeline/callTexts.ts";
import type { Entry } from "#/timeline/entry.ts";
import type { ChangedFile } from "#/timeline/row.ts";
import { textIn } from "#/timeline/toolCalls.ts";

type Counted = Pick<ChangedFile, "added" | "removed">;
const counts = new WeakMap<ToolCall, Counted>();
/** What a call has put in and taken out, in lines. */
function countIn(content: Call): Counted {
  if (content.call.changed !== undefined) {
    return content.call.changed;
  }
  const known = counts.get(content.call);
  if (known !== undefined) {
    return known;
  }
  const counted = editLinesOf(content.call);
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
