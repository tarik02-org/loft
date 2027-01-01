import { editLinesOf } from "@loft/domain/Thread";
import * as PosixPath from "@loft/utils/PosixPath";
import type { ComparedFolder, ToolCall, TurnFile } from "@loft/domain/Thread";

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
export function changedFiles(
  entries: ReadonlyArray<Entry>,
  saved: ReadonlyArray<TurnFile> = [],
  compared: ReadonlyArray<ComparedFolder> = [],
) {
  const primary = compared.find((folder) => folder.isPrimary)?.environment;
  const recorded = new Set(saved.map(({ path, at }) => JSON.stringify([at, path])));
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
    const roots = compared.filter((one) => one.environment === (at ?? primary));
    const main = roots.find((one) => one.isMain);
    const full = main === undefined || path.startsWith("~/") ? path : PosixPath.resolve(main.path, "", path);
    const key = JSON.stringify([at, path.replace(/^(?:\.\/)+/, "")]);
    if (recorded.has(key) || roots.some((one) => PosixPath.isWithin(full, one.path))) {
      continue;
    }
    const before = name === "write" ? undefined : files.get(key);
    const { added, removed } = countIn(content);
    const calls = before?.calls ?? [];
    calls.push({ item, content });
    const written = calls[0]?.content.call.name === "write";
    const total = (before?.file.added ?? 0) + added;
    files.set(key, {
      file: {
        path: before?.file.path ?? path,
        ...(at === undefined ? {} : { at }),
        added: written ? Math.max(0, total - removed) : total,
        removed: written ? 0 : (before?.file.removed ?? 0) + removed,
      },
      calls,
    });
  }
  return { saved, edited: [...files.values()] };
}
