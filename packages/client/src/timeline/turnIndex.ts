import type { CallId } from "@loft/domain/CallId";
import { toAgentsOf } from "@loft/domain/replies";
import type * as Thread from "@loft/domain/Thread";

interface TurnIndex {
  readonly events: ReadonlyArray<Thread.ItemHead>;
  readonly calls: ReadonlyArray<{ readonly call: Thread.ToolCall; readonly position: number }>;
  readonly ids: ReadonlyArray<CallId>;
  /** What agents of other threads ask, and what may answer them. */
  readonly mail: ReadonlyArray<Thread.ItemHead>;
}

const indexed = new WeakMap<Thread.Turn, TurnIndex>();

/** Only these items can change how other turns are drawn. */
export function indexOfTurn(turn: Thread.Turn): TurnIndex {
  const known = indexed.get(turn);
  if (known !== undefined) {
    return known;
  }

  const calls: Array<{ call: Thread.ToolCall; position: number }> = [];
  const events: Array<Thread.ItemHead> = [];
  const mail: Array<Thread.ItemHead> = [];
  for (const item of turn.items) {
    const { content, position } = item;
    if (content._tag === "Assistant") {
      for (const call of content.toolCalls) {
        calls.push({ call, position });
      }
      if (toAgentsOf(content) !== undefined) {
        mail.push(item);
      }
    } else if (content._tag === "User") {
      if (content.by?.isAwaited === true) {
        mail.push(item);
      }
    } else if (
      content._tag === "Choice" ||
      content._tag === "Handover" ||
      content._tag === "Restart" ||
      content._tag === "Report" ||
      content._tag === "Outcome"
    ) {
      events.push(item);
    }
  }

  const index = { calls, events, mail, ids: calls.map(({ call }) => call.callId) };
  indexed.set(turn, index);
  return index;
}

interface Calls {
  readonly first: ReadonlyMap<CallId, number>;
  readonly latest: ReadonlyMap<CallId, Thread.ToolCall>;
}

const loaded = new WeakMap<ReadonlyArray<Thread.Turn>, Calls>();

/** Scroll to the first occurrence; describe an outcome by the first call in the latest turn with that ID. */
export function callsIn(turns: ReadonlyArray<Thread.Turn>): Calls {
  const known = loaded.get(turns);
  if (known !== undefined) {
    return known;
  }

  const first = new Map<CallId, number>();
  const latest = new Map<CallId, Thread.ToolCall>();
  for (const turn of turns) {
    const { calls } = indexOfTurn(turn);
    for (const { call, position } of calls) {
      if (!first.has(call.callId)) {
        first.set(call.callId, position);
      }
    }
    for (let i = calls.length - 1; i >= 0; i -= 1) {
      const entry = calls[i];
      if (entry !== undefined) {
        latest.set(entry.call.callId, entry.call);
      }
    }
  }

  const index = { first, latest };
  loaded.set(turns, index);
  return index;
}
