import { tagged } from "@loft/domain/messageTags";
import { inLine } from "@loft/domain/setOff";
import { sinceSummary } from "@loft/domain/sinceSummary";
import type * as Thread from "@loft/domain/Thread";
import { tokensIn } from "@loft/domain/ThreadContext";
import { summaryItem } from "./summary.ts";
import { makeWay } from "@loft/plugin/server/Handover";
import type { HandoverRequest } from "@loft/plugin/server/Handover";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** In characters. */
const WHOLE = 16_000;
const LAST = 4;

const isSaid = ({ content }: Thread.Item) =>
  content._tag === "User" || (content._tag === "Assistant" && content.text !== "");

/** How it began or what was summed up, how it ended, and where the rest is. Agents have the tools for that anyway. */
function textOf({ items, title, recordOf }: HandoverRequest): string | undefined {
  const since = sinceSummary(items);
  const said = since.items.filter(isSaid);
  const first = since.summary === undefined ? said[0] : summaryItem(since.summary);
  const ends = [...new Set([...(first === undefined ? [] : [first]), ...said.slice(-LAST)])];
  const last = items.at(-1);
  const record = recordOf(ends, { characters: WHOLE });
  return record === undefined || last === undefined
    ? undefined
    : tagged("handover.brief", [
        `This conversation, ${inLine(title)}, has gone on before, with you or another agent, up to position ${last.position}. Below is only how it began or what it was summed up to, and how it ended.`,
        "Before you go on, read what the task needs of the rest: `read_thread` without `thread` reads around a position, and `search_threads` finds words in it. Do not ask the person for what stands there.",
        "",
        record.text,
      ]);
}

/** A few lines, and the way to the rest: for small windows, and where most of it will not matter. */
export const brief = makeWay({
  id: "brief",
  name: "Brief",
  options: Schema.Struct({}),
  takes: (request) =>
    Effect.sync(() => {
      const text = textOf(request);
      return text === undefined ? undefined : { reads: tokensIn(text) };
    }),
  make: (request) => Effect.sync(() => ({ _tag: "Text", text: textOf(request) ?? "" })),
});
