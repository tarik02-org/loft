import { VIEW_KEYS } from "@loft/domain/ThreadView";
import type { ThreadView, ViewKey } from "@loft/domain/ThreadView";
import type * as Thread from "@loft/domain/Thread";
import { spentOf, tokensOf } from "@loft/domain/Usage";

import { deedOfCall, groupOf, sightOf } from "#/timeline/inSight.ts";
import type { Deed } from "#/timeline/inSight.ts";
import type { Row } from "#/timeline/row.ts";
import * as RowId from "#/timeline/rowId.ts";

// Which rows of a thread a value of its view is about, so that they can be marked as somebody changes it.

export const changedKeys = (before: ThreadView, after: ThreadView): ReadonlyArray<ViewKey> =>
  VIEW_KEYS.filter((key) => before[key] !== after[key]);

const isOf = (key: ViewKey, deed: Deed): boolean => {
  const [of, name] = key.split(".");
  return name === (of === "only" ? deed : groupOf(deed));
};

/** The steps that are one line, or would be: several that nothing stands between, be that words or a step by itself. */
function stepsInARow(items: Thread.Turn["items"], view: ThreadView): ReadonlyArray<string> {
  const rows: Array<Array<string>> = [[]];
  const add = (id: string, deed: Deed) => {
    const { isOff, isKept, content } = sightOf(view, deed);
    if (isKept || (!isOff && content === "always")) {
      rows.push([]);
    } else if (!isOff) {
      rows.at(-1)?.push(id);
    }
  };
  for (const { position, content } of items) {
    if (content._tag === "Assistant") {
      if (content.thinking !== "") {
        add(RowId.part(RowId.item(position), "thought"), "thinking");
      }
      if (content.text !== "") {
        rows.push([]);
      }
      for (const call of content.toolCalls) {
        add(call.callId, deedOfCall(call));
      }
    } else if (content._tag !== "ToolResult") {
      rows.push([]);
    }
  }
  return rows.filter(({ length }) => length > 1).flat();
}

function idsIn({ first, items, usage }: Thread.Turn, key: ViewKey, view: ThreadView): ReadonlyArray<string> {
  if (key === "line" || key === "folds") {
    return [RowId.fold(first), RowId.working(first)];
  }
  if (key === "hasFiles") {
    return [RowId.changed(first)];
  }
  if (key === "hasPrice") {
    return tokensOf(spentOf(usage)) === 0 ? [] : [RowId.price(first)];
  }
  if (key === "hasEvents") {
    return items.flatMap(({ position, content }) => (content._tag === "Plugin" ? [RowId.item(position)] : []));
  }
  if (key === "isTogether") {
    return stepsInARow(items, view);
  }
  const last = items.findLast(({ content }) => content._tag === "Assistant")?.position;
  return items.flatMap(({ position, content }) => {
    if (content._tag !== "Assistant") {
      return [];
    }
    const id = RowId.item(position);
    return [
      ...(content.thinking !== "" && isOf(key, "thinking") ? [RowId.part(id, "thought")] : []),
      ...(content.text !== "" && position !== last && isOf(key, "words") ? [RowId.part(id, "text")] : []),
      ...content.toolCalls.filter((call) => isOf(key, deedOfCall(call))).map(({ callId }) => callId),
    ];
  });
}

/** The IDs of all that these are about, whether that is in sight or behind something. */
export const idsAbout = (
  turns: ReadonlyArray<Thread.Turn>,
  keys: ReadonlyArray<ViewKey>,
  view: ThreadView,
): ReadonlySet<string> => new Set(turns.flatMap((turn) => keys.flatMap((key) => idsIn(turn, key, view))));

/**
 * Whether a row is one of these, or has one behind it. What is in it, as the steps in a group, says so by itself, and
 * what woke the agent is itself what it tells of, whatever the agent did then.
 */
export const isAmong = (row: Row, ids: ReadonlySet<string>): boolean =>
  ids.size > 0 &&
  (ids.has(row.id) ||
    (row.kind === "news"
      ? row.all.some(({ id }) => ids.has(id))
      : "holds" in row && !row.expanded && row.holds.some((id) => ids.has(id))) ||
    (row.kind === "work-live" && ids.has(row.work.id)));
