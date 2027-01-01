import type { ToolCall } from "@loft/domain/Thread";

import { changesOf } from "#/timeline/callTexts.ts";
import type { Change } from "#/timeline/callTexts.ts";

/** Each replacement in a single call is located in the original text. */
function replaced(text: string, changes: ReadonlyArray<Change>): string | undefined {
  const edits = changes.map(({ before, after }) => ({ before, after, start: text.indexOf(before) }));
  let end = 0;
  const pieces: Array<string> = [];
  for (const { start, before, after } of edits.toSorted((a, b) => a.start - b.start)) {
    if (start < end || before === "" || start !== text.lastIndexOf(before)) {
      return undefined;
    }
    pieces.push(text.slice(end, start), after);
    end = start + before.length;
  }
  return pieces.join("") + text.slice(end);
}

/** A write tells us all of the file. An edit on its own tells us only the fragments it touched. */
export function reconstructed(calls: ReadonlyArray<ToolCall>): ReadonlyArray<Change> {
  let whole: string | undefined;
  const fragments: Array<Change> = [];
  for (const call of calls) {
    const changes = changesOf({ call });
    if (call.name === "write") {
      whole = changes[0]?.after;
      fragments.length = 0;
      continue;
    }
    if (whole !== undefined) {
      const next = replaced(whole, changes);
      if (next !== undefined) {
        whole = next;
        continue;
      }
      fragments.push({ before: "", after: whole });
      whole = undefined;
    }
    fragments.push(...changes);
  }
  return whole === undefined ? fragments : [{ before: "", after: whole }];
}
