import { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";
import { wordsIn } from "@loft/engine/progressUpdates";
import type { Block } from "@loft/engine/progressUpdates";

import { ownName } from "./isolation.ts";
import type { Assistant } from "./said.ts";

/** What was said and is not told yet. */
interface Unfinished {
  /** The API's ID of the answer, whose parts come one by one. */
  readonly answerId: string;
  readonly uuid: string;
  readonly blocks: ReadonlyArray<Block>;
}
/** All of an answer up to its next calls, which is one thing that was said, by the name of its last line. */
interface Finished {
  readonly uuid: string;
  readonly content: Thread.AssistantItem;
}

const NOTHING = { text: "", thinking: "" };

const blockOf = (block: Assistant["message"]["content"][number]): ReadonlyArray<Block> => {
  switch (block.type) {
    case "text":
      return [{ type: "text", words: block.text }];
    case "thinking":
      return [{ type: "thinking", words: block.thinking }];
    case "tool_use":
      return [{ type: "call", words: ownName(block.name) }];
    case "tool_result":
    case "other":
      return [];
  }
};

/** Puts answers together from their parts, and knows the calls in them that have no result yet. */
export const makeAnswerBuffer = () => {
  let unfinished: Unfinished | undefined;
  /** The block that comes in now. */
  let coming = NOTHING;
  /** By what they call. */
  const calls = new Map<CallId, string>();

  const finish = (toolCalls: ReadonlyArray<Thread.ToolCall> = [], isStopped = false): ReadonlyArray<Finished> => {
    if (unfinished === undefined) {
      return [];
    }
    const { uuid, blocks } = unfinished;
    const { text, thinking } = wordsIn(blocks);
    unfinished = undefined;
    const stopped = isStopped ? { stopped: true as const } : {};
    return text === "" && thinking === "" && toolCalls.length === 0
      ? []
      : [{ uuid, content: { _tag: "Assistant", text, thinking, toolCalls, error: null, ...stopped } }];
  };

  return {
    /** Another answer begins. What came before it was said in vain: the connection broke. */
    beginsAnew: (): void => {
      unfinished = undefined;
      coming = NOTHING;
    },
    /** The block that came in is over, or is in a line by now. */
    blockEnded: (): void => {
      coming = NOTHING;
    },
    grows: ({ text = "", thinking = "" }: Partial<typeof NOTHING>): void => {
      coming = { text: `${coming.text}${text}`, thinking: `${coming.thinking}${thinking}` };
    },
    /** A line has some of an answer. Answers what is finished by that: the answer before it, and all up to calls in it. */
    line: ({ uuid, message, aborted = false }: Assistant): ReadonlyArray<Finished> => {
      coming = NOTHING;
      const before = unfinished?.answerId === message.id ? [] : finish();
      const blocks = [...(unfinished?.blocks ?? []), ...message.content.flatMap(blockOf)];
      unfinished = { answerId: message.id, uuid, blocks };
      const toolCalls = message.content.flatMap((block) =>
        block.type === "tool_use"
          ? [{ callId: CallId.make(block.id), name: ownName(block.name), arguments: block.input }]
          : [],
      );
      toolCalls.forEach(({ callId, name }) => calls.set(callId, name));
      return toolCalls.length > 0 || aborted ? [...before, ...finish(toolCalls, aborted)] : before;
    },
    finish: (isStopped = false) => finish([], isStopped),
    /** A call has a result. Answers with what it called. */
    resultOf: (callId: CallId): string => {
      const name = calls.get(callId) ?? "";
      calls.delete(callId);
      return name;
    },
    /** Those that will have none, as nobody was asked for one. */
    giveUpCalls: (): ReadonlyArray<{ readonly callId: CallId; readonly name: string }> => {
      const left = [...calls].map(([callId, name]) => ({ callId, name }));
      calls.clear();
      return left;
    },
    /** What comes in, and is not told yet. */
    partial: (): Thread.AssistantItem | null => {
      const said = wordsIn(unfinished?.blocks ?? []);
      const text = `${said.text}${coming.text}`;
      const thinking = `${said.thinking}${coming.thinking}`;
      return text === "" && thinking === "" ? null : { _tag: "Assistant", text, thinking, toolCalls: [], error: null };
    },
  };
};
