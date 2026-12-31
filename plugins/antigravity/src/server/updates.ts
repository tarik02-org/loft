import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

// What Antigravity says over ACP, as far as Loft reads it. It has more in each than the protocol says: names of tools, and
// the tokens of a turn.

const Usage = Schema.Struct({
  /** Without what was read from the cache. */
  inputTokens: Schema.Finite,
  /** With the thoughts. */
  outputTokens: Schema.Finite,
  cachedReadTokens: Schema.Finite,
  cachedWriteTokens: Schema.Finite,
});
export type TurnUsage = typeof Usage.Type;

const Chunk = Schema.Struct({
  sessionUpdate: Schema.Literals(["agent_message_chunk", "agent_thought_chunk", "user_message_chunk"]),
  content: Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
  /** That of the step, which it has for good. */
  messageId: Schema.optionalKey(Schema.String),
});
const Call = Schema.Struct({
  sessionUpdate: Schema.Literals(["tool_call", "tool_call_update"]),
  toolCallId: Schema.String,
  name: Schema.optionalKey(Schema.String),
  /** `pending`, `in_progress`, `completed` or `failed`. */
  status: Schema.optionalKey(Schema.NullOr(Schema.String)),
  rawInput: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
  rawOutput: Schema.optionalKey(Schema.Json),
});
export type CallUpdate = typeof Call.Type;
const Used = Schema.Struct({
  sessionUpdate: Schema.Literal("usage_update"),
  /** How large the conversation is, in tokens. */
  used: Schema.Finite,
  _meta: Schema.optionalKey(
    Schema.Struct({ antigravity: Schema.optionalKey(Schema.Struct({ turnUsage: Schema.optionalKey(Usage) })) }),
  ),
});
const Update = Schema.Union([Chunk, Call, Used]);
export type Update = typeof Update.Type;

const decode = Schema.decodeUnknownOption(Schema.Struct({ sessionId: Schema.String, update: Update }));
/** Those that Loft has no use for are none. */
export const updateIn = (params: unknown): Update | undefined =>
  Option.getOrUndefined(Option.map(decode(params), ({ update }) => update));

/** What the agent is told in the middle of a turn, as it looks only then which tools there are. */
export const OTHER_TOOLS = "Your tools have changed. Go on.";

/** The server of tools in the plugin that Loft gives it: that is how it calls Loft's tools. */
export const [PLUGIN, SERVER] = ["loft", "tools"];
const PREFIX = `mcp_${PLUGIN}_${SERVER}_`;
export const isOwn = (name: string | undefined): boolean => name?.startsWith(PREFIX) === true;
export const ownName = (name: string): string => (isOwn(name) ? name.slice(PREFIX.length) : name);
/** What it has each call say beside what the tool wants, for people. */
export const ownInput = (input: NonNullable<CallUpdate["rawInput"]>) => Struct.omit(input, ["toolSummary"]);

/** Names are Loft's for messages of people and for results, and Antigravity's for all else. */
export const messageName = (message: string): string => `user:${message}`;
export const resultName = (callId: string): string => `result:${callId}`;
export const callName = (callId: string): string => `call:${callId}`;
/** What of a conversation the agent has for good, but for messages: it does not say which ones those were. */
export const namesIn = (updates: ReadonlyArray<Update>): ReadonlyArray<string> => {
  const names: Array<string> = [];
  for (const update of updates) {
    if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
      names.push(callName(update.toolCallId));
      // One that was cut off is told as failed.
      if (update.status === "completed") {
        names.push(resultName(update.toolCallId));
      }
    } else if ("content" in update && update.messageId !== undefined) {
      names.push(update.messageId);
    }
  }
  return names;
};
