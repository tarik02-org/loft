import type { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";

/** Of the last turn, where it begins is enough. */
export const LAST_TURN = { turns: 1, items: 1 };

/** A call that an agent has made and that has not answered yet. */
export interface OpenCall {
  readonly call: Thread.ToolCall;
  /** In milliseconds since the epoch. */
  readonly since: number;
}

/** The calls that an agent at work waits for, by what its turn shows: `items` are of that turn. */
export function openCallsIn(items: ReadonlyArray<Thread.Item>): ReadonlyArray<OpenCall> {
  const answered = new Set<CallId>(
    items.flatMap(({ content }) => (content._tag === "ToolResult" ? [content.callId] : [])),
  );
  return items.flatMap(({ content, createdAt }) =>
    content._tag === "Assistant"
      ? content.toolCalls.filter(({ callId }) => !answered.has(callId)).map((call) => ({ call, since: createdAt }))
      : [],
  );
}
