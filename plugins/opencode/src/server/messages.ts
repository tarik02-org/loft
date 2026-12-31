import { CallId } from "@loft/domain/CallId";
import type { Usage } from "@loft/domain/Engine";
import type { ModelId } from "@loft/domain/Model";
import type * as Thread from "@loft/domain/Thread";
import type { EngineEvent, Work } from "@loft/engine/Engine";
import type { RunningCall } from "@loft/plugin/server/HarnessCalls";

import type { Assistant, Message, Tokens, ToolPart, Trouble } from "./api.ts";

// What OpenCode's messages mean to Loft. They are read again after each thing that happens, and after Loft was away: all
// that is told has the same name each time, so what was told before is written once.

/** By what OpenCode knows Loft's tools: as those of a server of this name. */
export const SERVER = "loft";
const PREFIX = `${SERVER}_`;
const ownName = (name: string): string => (name.startsWith(PREFIX) ? name.slice(PREFIX.length) : name);

const isTool = (part: Assistant["content"][number]): part is ToolPart => part.type === "tool";
const toolsIn = (message: Message): ReadonlyArray<ToolPart> =>
  message.type === "assistant" && "content" in message ? message.content.filter(isTool) : [];
const isAssistant = (message: Message): message is Assistant => message.type === "assistant" && "content" in message;
const inputOf = ({ state: { input } }: ToolPart): Thread.ToolCall["arguments"] =>
  typeof input === "string" ? {} : input;
const isOver = ({ state: { status } }: ToolPart): boolean => status === "completed" || status === "error";

/** What is over in a conversation, by the names that Loft is told. */
export const namesIn = (messages: ReadonlyArray<Message>): ReadonlyArray<string> =>
  messages.flatMap((message) => [
    message.id,
    ...toolsIn(message)
      .filter(isOver)
      .map(({ id }) => resultName(id)),
  ]);
/** Those of calls that OpenCode has an answer to. */
export const callsOver = (messages: ReadonlyArray<Message>): ReadonlyArray<string> =>
  messages
    .flatMap(toolsIn)
    .filter(isOver)
    .map(({ id }) => id);

/** Those that wait for an answer. */
export const runningIn = (messages: ReadonlyArray<Message>): ReadonlyArray<RunningCall> =>
  messages
    .flatMap(toolsIn)
    .filter(({ state }) => state.status === "running")
    .map((part) => ({ id: part.id, name: ownName(part.name), input: inputOf(part) }));

/** Names are Loft's for messages of people, and OpenCode's for all else. */
export const resultName = (callId: string): string => `result:${callId}`;

const usageOf = ({ input, output, reasoning, cache }: Tokens): Usage => ({
  input,
  output: output + reasoning,
  cacheRead: cache.read,
  cacheWrite: cache.write,
  cost: null,
});
const plus = (one: Usage | undefined, other: Usage): Usage =>
  one === undefined
    ? other
    : {
        input: one.input + other.input,
        output: one.output + other.output,
        cacheRead: one.cacheRead + other.cacheRead,
        cacheWrite: one.cacheWrite + other.cacheWrite,
        cost: null,
      };

/** How a turn ended, as OpenCode has it. */
export interface TurnEnd {
  readonly message: string;
  readonly outcome: string;
  /** What went wrong in its last step, if anything did. */
  readonly trouble: Trouble | undefined;
  readonly used: Extract<EngineEvent, { readonly _tag: "Ended" }>["used"];
}

interface Reading {
  /** What Loft may be told now, in order. A turn that has ended is told up to there, and the rest is read once more. */
  readonly events: ReadonlyArray<EngineEvent>;
  readonly end: TurnEnd | undefined;
  /** Requests to models that are over, by the names of their answers. */
  readonly works: ReadonlyMap<string, Work>;
}

interface ReadingOptions {
  readonly model: ModelId;
  /** Loft's name of a message, by OpenCode's. */
  readonly messageOf: (there: string) => string | undefined;
  /** Whether Loft has heard the request of a call: until then nobody is told of it, as it may still be lost. */
  readonly isHeard: (callId: string) => boolean;
  /** The call that Loft has ended the turn behind: what the model still said is of no use. */
  readonly last: string | undefined;
}

/** Reads what came after the last turn that Loft knows the end of. */
export const readMessages = (
  messages: ReadonlyArray<Message>,
  { model, messageOf, isHeard, last }: ReadingOptions,
): Reading => {
  const events: Array<EngineEvent> = [];
  const works = new Map<string, Work>();
  /** Tokens of an answer are known once its calls are over. They are told with the next one, or with the end. */
  let owed: Usage | undefined;
  let context: number | undefined;
  let trouble: Trouble | undefined;
  let isBehind = false;
  const paid = () => {
    const used =
      owed === undefined ? {} : { used: { models: { [model]: owed }, ...(context === undefined ? {} : { context }) } };
    owed = undefined;
    return used;
  };
  const read = (events_: ReadonlyArray<EngineEvent>, end?: TurnEnd): Reading => ({ events: events_, end, works });

  for (const [at, message] of messages.entries()) {
    if (message.type === "user") {
      const messageId = messageOf(message.id);
      if (messageId !== undefined) {
        events.push({ _tag: "Taken", messageId, nativeId: message.id });
      }
    } else if (message.type === "compaction" && "status" in message) {
      if (message.status === "completed") {
        events.push({ _tag: "Compacted", nativeId: message.id, summary: message.summary ?? "", ...paid() });
      }
    } else if (message.type === "idle" && "outcome" in message) {
      return read(events, { message: message.id, outcome: message.outcome, trouble, used: paid().used });
    } else if (isAssistant(message)) {
      const { id, content, time, finish = "unknown", tokens, error } = message;
      const tools = toolsIn(message);
      const isSaid = time.streamed !== undefined || time.completed !== undefined;
      // One that something follows was cut off, and stays as it is.
      const isLast = at === messages.length - 1;
      if (isLast && !isBehind && (!isSaid || !tools.every((part) => isOver(part) || isHeard(part.id)))) {
        return read(events);
      }
      trouble = error;
      const textOf = (type: "text" | "reasoning") =>
        content.flatMap((part) => (part.type === type ? [part.text] : [])).join("\n\n");
      const [text, thinking] = [textOf("text"), textOf("reasoning")];
      if (!isBehind && (text !== "" || thinking !== "" || tools.length > 0)) {
        events.push({
          _tag: "Item",
          nativeId: id,
          content: {
            _tag: "Assistant",
            text,
            thinking,
            toolCalls: tools.map((part) => ({
              callId: CallId.make(part.id),
              name: ownName(part.name),
              arguments: inputOf(part),
            })),
            error: null,
            ...(error?.type === "aborted" && tools.length === 0 ? { stopped: true as const } : {}),
          },
          ...paid(),
        });
      }
      for (const { id: callId, name, state } of isBehind ? [] : tools) {
        if (state.status === "completed" || state.status === "error") {
          const isStopped = state.error?.type === "aborted";
          const said = (state.content ?? []).flatMap((part) => part.text ?? []).join("\n");
          events.push({
            _tag: "Item",
            nativeId: resultName(callId),
            content: {
              _tag: "ToolResult",
              callId: CallId.make(callId),
              name: ownName(name),
              text: isStopped ? "" : said === "" ? (state.error?.message ?? "") : said,
              isError: state.status === "error",
              ...(isStopped ? { stopped: true as const } : {}),
            },
          });
        }
      }
      if (time.completed !== undefined && tokens !== undefined) {
        const used = usageOf(tokens);
        owed = plus(owed, used);
        context = used.input + used.cacheRead + used.cacheWrite + used.output;
        if (error === undefined) {
          works.set(id, {
            _tag: "ModelCall",
            model,
            from: time.created,
            to: time.streamed ?? time.completed,
            outcome: finish,
            used,
          });
        }
      }
      if (isLast && time.completed === undefined) {
        // Its calls still run.
        return read(events);
      }
      isBehind ||= tools.some((part) => part.id === last);
    }
  }
  return read(events);
};
