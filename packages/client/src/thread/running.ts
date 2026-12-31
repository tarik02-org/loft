import type { CallId } from "@loft/domain/CallId";
import { ASK_TOOL } from "@loft/domain/OwnTool";
import type * as Thread from "@loft/domain/Thread";

import type { Work } from "#/timeline/row.ts";
import { argument, threadOf } from "#/timeline/toolCalls.ts";
import { kindOf, liveLabel } from "#/timeline/toolLabels.ts";

export interface RunningCommand {
  readonly callId: CallId;
  /** What it is for, or what runs. */
  readonly title: string;
  /** Set for one that is about another thread, whose title says more. */
  readonly about?: { readonly threadId: string; readonly titled: (thread: string | undefined) => string };
  readonly since: number;
  /** The agent has gone on without it. */
  readonly isLeft: boolean;
  readonly silence?: Thread.CallSilence | undefined;
}

/** Calls that the agent went on without, by their IDs, with their silence if they are silent. */
type LeftCalls = ReadonlyMap<CallId, Thread.CallSilence | undefined>;

export const leftIn = ({ tools }: Pick<Thread.Live, "tools">): LeftCalls =>
  new Map(tools.filter(({ isLeft }) => isLeft === true).map(({ callId, silence }) => [callId, silence]));

/**
 * The commands and scripts of a thread's agent that have no result yet, and all calls that it went on without: `left`.
 */
export function commandsIn(
  turns: ReadonlyArray<Thread.Turn>,
  left: LeftCalls = new Map(),
): ReadonlyArray<RunningCommand> {
  const last = turns.at(-1);
  const over = new Set(
    turns.flatMap(({ items }) =>
      items.flatMap(({ content }) => (content._tag === "ToolResult" ? [content.callId] : [])),
    ),
  );
  const isRunning = (callId: CallId, turn: Thread.Turn) =>
    left.has(callId) || (turn === last && turn.state === "running" && !over.has(callId));
  const some = left.size === 0 ? turns.slice(-1) : turns;
  return some.flatMap((turn) =>
    turn.items.flatMap((item) =>
      item.content._tag !== "Assistant"
        ? []
        : item.content.toolCalls.flatMap((call, index): ReadonlyArray<RunningCommand> => {
            const work: Work = {
              id: call.callId,
              at: item.createdAt,
              status: "running",
              item,
              content: { _tag: "Call", call, index, result: undefined, output: "", calls: [] },
            };
            const { action } = kindOf(work);
            const isLeft = left.has(call.callId);
            const threadId = threadOf(work);
            // Its card is where a person answers or ends it.
            return call.name === ASK_TOOL ||
              !isRunning(call.callId, turn) ||
              (!isLeft && action !== "command" && action !== "script")
              ? []
              : [
                  {
                    callId: call.callId,
                    title: argument(work, "description") ?? liveLabel(work),
                    ...(threadId === undefined
                      ? {}
                      : { about: { threadId, titled: (thread) => liveLabel(work, thread) } }),
                    since: item.createdAt,
                    isLeft,
                    silence: left.get(call.callId),
                  },
                ];
          }),
    ),
  );
}
