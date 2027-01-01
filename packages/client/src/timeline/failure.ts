import type * as Thread from "@loft/domain/Thread";

import * as RowId from "#/timeline/rowId.ts";

/** Why the last run failed. */
interface Failure {
  /** The ID of its row in the conversation. */
  readonly row: string;
  readonly title: string;
  readonly item: Thread.ItemHead;
  /** Of a long one only the beginning. */
  readonly text: string;
  /** Set if the provider would not do more until a time that it told. */
  readonly limit?: Thread.Limit | undefined;
}

export const reasonIn = (content: Thread.ItemContent): string | undefined =>
  content._tag === "Assistant" ? (content.error ?? undefined) : content._tag === "Failure" ? content.text : undefined;

export const TITLES = {
  Assistant: "The model didn't answer",
  Failure: "The agent can't continue",
} as const;

/** The thread starts before the next turn and ends after its last item. */
export const betweenTurns = (thread: Thread.Thread, state: Thread.ThreadState, last: Thread.Turn | undefined) =>
  state === "running" && last?.state !== "running" && thread.pendingFailover === undefined;

/** What the conversation ends with, if that is a reason; nothing where it does not say why. */
export function failureIn(turns: ReadonlyArray<Thread.Turn>): Failure | undefined {
  const item = turns
    .at(-1)
    ?.items.findLast(({ content }) => content._tag === "Assistant" || content._tag === "Failure");
  const text = item === undefined ? undefined : reasonIn(item.content);
  if (
    item === undefined ||
    text === undefined ||
    (item.content._tag !== "Assistant" && item.content._tag !== "Failure")
  ) {
    return undefined;
  }
  const { _tag: kind, limit } = item.content;
  return {
    row: RowId.part(RowId.item(item.position), "error"),
    title: TITLES[kind],
    item,
    text,
    limit,
  };
}
