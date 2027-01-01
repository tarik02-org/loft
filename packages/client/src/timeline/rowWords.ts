import type * as Thread from "@loft/domain/Thread";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Plural from "@loft/utils/Plural";

import type { WorkUnder } from "#/timeline/row.ts";

/** Markdown on one line, without its marks. */
export const plainLine = (markdown: string | undefined) =>
  Excerpt.line((markdown ?? "").replace(/^\s*(?:#+|>|[-*+])\s+/gm, "").replace(/\*\*|`/g, ""));

/** What became of a subagent, by its report. */
export const OUTCOMES = {
  done: "Completed",
  blocked: "Blocked",
  failed: "Failed",
  stopped: "Stopped",
  waiting: "Still waiting",
} as const;

/** What a turn took, in the row under its answer: `26s`, `14 steps`. */
export const tookOf = ({
  took,
  steps,
  activeAgents,
  askedBy,
}: Pick<WorkUnder, "took" | "steps" | "activeAgents" | "askedBy">): ReadonlyArray<string> => [
  ...(took === undefined ? [] : [took]),
  ...(steps === 0 ? [] : [Plural.count(steps, "step")]),
  ...(activeAgents === 0 ? [] : [Plural.count(activeAgents, "active agent")]),
  ...(askedBy === undefined ? [] : [askedBy]),
];

/** What there is more to read of something that happened to the conversation. */
export const moreIn = (content: Thread.ItemContent) =>
  content._tag === "Compaction"
    ? content.summary
    : content._tag === "User" || content._tag === "Instructions"
      ? content.text
      : undefined;
