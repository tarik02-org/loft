import { isSentOut, withoutAnswers } from "@loft/domain/replies";
import type * as Thread from "@loft/domain/Thread";
import type { ThreadCard } from "@loft/domain/ThreadCard";
import { wordsSaid } from "@loft/domain/wordsSaid";
import * as Excerpt from "@loft/utils/Excerpt";

/** Of what an agent said: a card has room for a few lines. */
const LONGEST_SAID = 600;
const MOST_CALLS = 3;

function saidIn({ content, parts }: Thread.ItemHead): ThreadCard["said"] {
  if (content._tag !== "Assistant") {
    return null;
  }
  if (content.error !== null) {
    return { text: Excerpt.start(content.error, LONGEST_SAID), isError: true, isSentOut: false };
  }
  const isWhole = content.stopped !== true && !parts.some(({ path }) => path === "/text");
  const words = wordsSaid(withoutAnswers(content.text), isWhole);
  return words === ""
    ? null
    : { text: Excerpt.start(words, LONGEST_SAID), isError: false, isSentOut: isSentOut(content.text, isWhole) };
}

/** What a card shows of the last turns of a thread, the last one last. */
export function cardOf(turns: ReadonlyArray<Thread.Turn>): Omit<ThreadCard, "usage"> {
  const last = turns.flatMap(({ items }) => items).findLast((item) => saidIn(item) !== null);
  const now = turns.at(-1);
  const done = new Set(
    now?.items.flatMap(({ content }) => (content._tag === "ToolResult" ? [content.callId] : [])) ?? [],
  );
  const works = now?.state === "running" ? now : undefined;
  const calls =
    works !== undefined
      ? works.items.flatMap(({ content }) => (content._tag === "Assistant" ? content.toolCalls : []))
      : [];
  return {
    worksSince: works?.startedAt ?? null,
    said: last === undefined ? null : saidIn(last),
    calls: calls.slice(-MOST_CALLS).map((call) => ({ call, isDone: done.has(call.callId) })),
  };
}
