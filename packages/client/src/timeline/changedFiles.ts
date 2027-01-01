import { editLinesOf } from "@loft/domain/Thread";
import * as PosixPath from "@loft/utils/PosixPath";
import type { ToolCall, TurnFile } from "@loft/domain/Thread";

import type { Call } from "#/timeline/callTexts.ts";
import type { Entry } from "#/timeline/entry.ts";
import type { Work, ChangedFile } from "#/timeline/row.ts";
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

/** One file may be named relative to the main folder, or by its absolute path. */
export function changedFiles(entries: ReadonlyArray<Entry>, saved: ReadonlyArray<TurnFile> = []) {
  const primary = saved.find((file) => file.environment !== undefined)?.environment;
  const folders = new Map(saved.flatMap(({ folder, at }) => (folder === undefined ? [] : [[at, folder] as const])));
  const keyOf = (path: string, at: string | undefined) => {
    const folder = folders.get(at);
    const full = folder === undefined ? path.replace(/^(?:\.\/)+/, "") : PosixPath.resolve(folder, "", path);
    return JSON.stringify([at, full]);
  };
  const recorded = new Set(saved.map(({ path, at }) => keyOf(path, at)));
  const files = new Map<
    string,
    { file: ChangedFile; calls: Array<{ readonly item: Work["item"]; readonly content: Call }> }
  >();
  for (const entry of entries) {
    if (entry._tag !== "Work" || entry.work.status !== "done" || entry.work.content._tag !== "Call") {
      continue;
    }
    const { content, item } = entry.work;
    const { name, arguments: given } = content.call;
    const path = name === "edit" || name === "write" ? textIn(content.call, "path") : undefined;
    if (path === undefined) {
      continue;
    }
    const at = typeof given["at"] === "string" && given["at"] !== primary ? given["at"] : undefined;
    const key = keyOf(path, at);
    if (recorded.has(key)) {
      continue;
    }
    const before = files.get(key);
    const { added, removed } = countIn(content);
    const calls = before?.calls ?? [];
    calls.push({ item, content });
    files.set(key, {
      file: {
        path: before?.file.path ?? path,
        ...(at === undefined ? {} : { at }),
        added: (before?.file.added ?? 0) + added,
        removed: (before?.file.removed ?? 0) + removed,
      },
      calls,
    });
  }
  return { saved, edited: [...files.values()] };
}
