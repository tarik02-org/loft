import { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";

import { ownName } from "./isolation.ts";
import type { Assistant } from "./said.ts";

/** What was said and is not told yet. */
interface Unfinished {
  /** The API's ID of the answer, whose parts come one by one. */
  readonly answerId: string;
  readonly uuid: string;
  readonly text: string;
  readonly thinking: string;
}
/** All of an answer up to its next calls, which is one thing that was said, by the name of its last line. */
interface Finished {
  readonly uuid: string;
  readonly content: Thread.AssistantItem;
}

const NOTHING = { text: "", thinking: "" };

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
    const { uuid, text, thinking } = unfinished;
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
      const text = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
      const thinking = message.content.flatMap((block) => (block.type === "thinking" ? [block.thinking] : [])).join("");
      unfinished = {
        answerId: message.id,
        uuid,
        text: `${unfinished?.text ?? ""}${text}`,
        thinking: `${unfinished?.thinking ?? ""}${thinking}`,
      };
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
      const text = `${unfinished?.text ?? ""}${coming.text}`;
      const thinking = `${unfinished?.thinking ?? ""}${coming.thinking}`;
      return text === "" && thinking === "" ? null : { _tag: "Assistant", text, thinking, toolCalls: [], error: null };
    },
  };
};
