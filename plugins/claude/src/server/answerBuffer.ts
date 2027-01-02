import { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";
import { needsTokens, wordsIn } from "@loft/engine/progressUpdates";
import type { Part } from "@loft/engine/progressUpdates";

import { ownName } from "./isolation.ts";
import type { Assistant } from "./said.ts";

/** What was said and is not told yet. */
interface Unfinished {
  /** The API's ID of the answer, whose parts come one by one. */
  readonly answerId: string;
  readonly uuid: string;
  readonly model: string;
  readonly parts: ReadonlyArray<Part>;
  /** Set once it is all up to these, and only waits for what the answer took. */
  readonly toolCalls?: ReadonlyArray<Thread.ToolCall>;
}
/** All of an answer up to its next calls, which is one thing that was said, by the name of its last line. */
interface Finished {
  readonly uuid: string;
  readonly content: Thread.AssistantItem;
}

const NOTHING = { text: "", thinking: "" };

const partOf = (block: Assistant["message"]["content"][number]): ReadonlyArray<Part> => {
  switch (block.type) {
    case "text":
      return [{ _tag: "Text", words: block.text }];
    case "thinking":
      return [{ _tag: "Thought", words: block.thinking }];
    case "tool_use":
      return [{ _tag: "Call", name: ownName(block.name) }];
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
  /** What went to thinking in the answer that comes in, once that is said. */
  let thinkingTokens: number | undefined;
  /** The one of the last line. */
  let answerId: string | undefined;
  /** By what they call. */
  const calls = new Map<CallId, string>();

  const finish = (isStopped = false): ReadonlyArray<Finished> => {
    if (unfinished === undefined) {
      return [];
    }
    const { uuid, model, parts, toolCalls = [] } = unfinished;
    const { text, thinking } = wordsIn(parts, { model, thinkingTokens });
    unfinished = undefined;
    const stopped = isStopped ? { stopped: true as const } : {};
    return text === "" && thinking === "" && toolCalls.length === 0
      ? []
      : [{ uuid, content: { _tag: "Assistant", text, thinking, toolCalls, error: null, ...stopped } }];
  };

  /** Calls are not kept waiting for what an answer took any longer. */
  const letGo = (): ReadonlyArray<Finished> => (unfinished?.toolCalls === undefined ? [] : finish());

  return {
    /** Another answer begins. What came before it was said in vain, but for its calls: the connection broke. */
    beginsAnew: (): ReadonlyArray<Finished> => {
      const before = letGo();
      unfinished = undefined;
      coming = NOTHING;
      thinkingTokens = undefined;
      return before;
    },
    letGo,
    /** What went to thinking in all of the answer, which comes at its end. */
    took: (tokens: number | undefined): ReadonlyArray<Finished> => {
      thinkingTokens = tokens;
      return letGo();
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
      const isOther = unfinished !== undefined && unfinished.answerId !== message.id;
      const before = isOther ? finish() : letGo();
      if (answerId !== message.id) {
        thinkingTokens = undefined;
      }
      answerId = message.id;
      const model = message.model ?? "";
      const parts = [...(unfinished?.parts ?? []), ...message.content.flatMap(partOf)];
      unfinished = { answerId: message.id, uuid, model, parts };
      const toolCalls = message.content.flatMap((block) =>
        block.type === "tool_use"
          ? [{ callId: CallId.make(block.id), name: ownName(block.name), arguments: block.input }]
          : [],
      );
      toolCalls.forEach(({ callId, name }) => calls.set(callId, name));
      if (toolCalls.length === 0 && !aborted) {
        return before;
      }
      unfinished = { ...unfinished, toolCalls };
      return !aborted && needsTokens(parts, { model, thinkingTokens }) ? before : [...before, ...finish(aborted)];
    },
    finish,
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
      const said = wordsIn(unfinished?.parts ?? [], { model: unfinished?.model ?? "" });
      const text = `${said.text}${coming.text}`;
      const thinking = `${said.thinking}${coming.thinking}`;
      return text === "" && thinking === "" ? null : { _tag: "Assistant", text, thinking, toolCalls: [], error: null };
    },
  };
};
