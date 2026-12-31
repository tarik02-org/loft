import type { CallId } from "@loft/domain/CallId";
import { Answer, FormAsk, VisitAsk } from "@loft/domain/Request";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";

import type { JsonObject, McpToolList, McpToolResult } from "./McpContent.ts";
import type { McpEvents } from "./McpEvents.ts";
import type { McpError } from "./McpError.ts";
import type { McpSkills } from "./McpSkills.ts";

/**
 * What a server wants to know before it goes on. It is JSON, holds all the server needs to continue, and may be
 * answered days later on another connection. It is the server's own text: do not show it, and keep it as a secret.
 */
export const McpWaiting = Schema.Union([
  Schema.Struct({
    asks: Schema.Array(Schema.Struct({ key: Schema.String, ask: Schema.Union([FormAsk, VisitAsk]) })),
    requestState: Schema.NullOr(Schema.String),
    isRefusal: Schema.Literal(false),
  }),
  /** Servers of 2025 refuse a call until a page was visited, and then want the same call again, without answers. */
  Schema.Struct({
    asks: Schema.Array(Schema.Struct({ key: Schema.String, ask: VisitAsk })),
    requestState: Schema.Null,
    isRefusal: Schema.Literal(true),
  }),
]);
export type McpWaiting = typeof McpWaiting.Type;

/** What a server can ask of a person. */
export type McpAsk = typeof FormAsk.Type | typeof VisitAsk.Type;

/** A question left out counts as dismissed. */
export const McpAnswered = Schema.Struct({
  waiting: McpWaiting,
  answers: Schema.Array(Schema.Struct({ key: Schema.String, answer: Answer })),
});
export type McpAnswered = typeof McpAnswered.Type;

export type McpOutcome<A> =
  | { readonly _tag: "Done"; readonly value: A }
  /** Ask the person, then make the same request again with `answered`. It may ask more than once. */
  | { readonly _tag: "InputRequired"; readonly waiting: McpWaiting };

/** A question that comes in the middle of a call, which only servers of 2025 ask. */
export interface McpLiveAsk {
  readonly ask: McpAsk;
  /** The calls that run. With more than one there is no telling which of them asks: the protocol does not say. */
  readonly callIds: ReadonlyArray<CallId>;
}

export type McpOnAsk = (question: McpLiveAsk) => Effect.Effect<Answer>;

export interface McpProgress {
  readonly progress: number;
  readonly total: number | null;
  readonly message: string | null;
}

export interface McpCallOptions {
  readonly answered?: McpAnswered;
  /** How `onAsk` names the call. */
  readonly callId?: CallId;
  /** Gets the newest state, and not each one if they come faster than it takes them. */
  readonly onProgress?: (progress: McpProgress) => Effect.Effect<void>;
}

export type McpChange = "Tools" | "Resources";

/** What a server says of itself. Two servers may say the same. */
interface McpServerInfo {
  readonly name: string;
  readonly version: string;
  /** For the model, and as untrusted as a tool's result. */
  readonly instructions: string;
  readonly protocolVersion: string;
  /** What it says that it can do, by the names of the protocol: `tools`, `resources`. */
  readonly capabilities: ReadonlyArray<string>;
}

/**
 * A connection to one server, for as long as its scope is open. After `McpUnreachable`, make a new one; it does not
 * connect again by itself, except to hear of changes and events.
 *
 * All that comes from the server is untrusted. Names and descriptions are free of hidden characters, results are not.
 */
export interface McpConnection {
  readonly server: McpServerInfo;
  /** From the cache for as long as the server said the list is good, unless it told of a change. */
  readonly tools: Effect.Effect<McpToolList, McpError>;
  /** Interrupting it cancels the call on the server. */
  readonly callTool: (
    name: string,
    input: JsonObject,
    options?: McpCallOptions,
  ) => Effect.Effect<McpOutcome<McpToolResult>, McpError>;
  /** Which list to read again. It ends at once if the server never tells. */
  readonly changes: Stream.Stream<McpChange, McpError>;
  readonly skills: McpSkills;
  readonly events: McpEvents;
}
