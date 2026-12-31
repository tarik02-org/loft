import { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";

type Given = Pick<Thread.Item, "position" | "createdAt" | "content"> & { readonly parts?: Thread.ItemHead["parts"] };

export const headOf = (item: Given): Thread.ItemHead => ({ parts: [], ...item });

/** A turn with these items, which took from the first to the last of them. */
export const turnOf = (items: ReadonlyArray<Given>, more: Partial<Thread.Turn> = {}): Thread.Turn => {
  const [first, last] = [items[0], items.at(-1)];
  const isStopped = last !== undefined && "stopped" in last.content;
  return {
    ordinal: 1,
    first: first?.position ?? 0,
    state: isStopped ? "stopped" : "done",
    startedAt: first?.createdAt ?? 0,
    endedAt: last?.createdAt ?? 0,
    usage: {},
    isShared: false,
    context: null,
    items: items.map(headOf),
    ...more,
  };
};

/** An item at a position, said a second after the one before it. */
export const itemAt = (position: number, content: Thread.ItemContent): Thread.Item => ({
  position,
  createdAt: position * 1000,
  content,
});
/** What a person says there. */
export const userAt = (
  position: number,
  text = "go",
  more: Partial<Omit<Thread.UserItem, "_tag" | "text">> = {},
): Thread.Item => itemAt(position, { _tag: "User", text, ...more });

/** What the model says, with the calls it makes. */
export const says = (
  text: string,
  toolCalls: ReadonlyArray<Thread.ToolCall> = [],
  thinking = "",
): Thread.AssistantItem => ({ _tag: "Assistant", text, thinking, toolCalls, error: null });
export const bash = (callId: string, command = "ls"): Thread.ToolCall => ({
  callId: CallId.make(callId),
  name: "bash",
  arguments: { command },
});
/** What such a command came to. */
export const resultAt = (position: number, callId: string, more: Partial<Thread.ToolResultItem> = {}): Thread.Item =>
  itemAt(position, {
    _tag: "ToolResult",
    callId: CallId.make(callId),
    name: "bash",
    text: "out",
    isError: false,
    ...more,
  });
