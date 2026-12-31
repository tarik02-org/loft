import * as Schema from "effect/Schema";

import { wholeIn } from "./limits.ts";
import { McpServerName } from "./McpServer.ts";
import { ThreadId } from "./Thread.ts";

export const SubscriptionId = Schema.String.pipe(Schema.brand("SubscriptionId"));
export type SubscriptionId = typeof SubscriptionId.Type;

export const EVENTS = { min: 1, max: 10_000 } as const;
/** When a subscription ends by itself, by whichever comes first; never with neither. */
export const Until = Schema.Struct({
  /** After so many events. */
  events: Schema.NullOr(wholeIn(EVENTS)),
  /** At this time, in milliseconds since the epoch. */
  at: Schema.NullOr(Schema.Finite),
});
export type Until = typeof Until.Type;

/** Loft itself, which tells of its threads. No MCP server can be called so, as their names have no capital letters. */
export const LOFT = "Loft";
export const SourceName = Schema.Union([Schema.Literal(LOFT), McpServerName]);
export type SourceName = typeof SourceName.Type;

/** What a thread wants to hear of. */
export const NewSubscription = Schema.Struct({
  server: SourceName,
  event: Schema.NonEmptyString,
  arguments: Schema.Record(Schema.String, Schema.Json),
  /** What to do when it happens, for the agent: it is given back with each event. */
  note: Schema.NonEmptyString,
  until: Until,
});
export type NewSubscription = typeof NewSubscription.Type;

/**
 * Who or what ended it: its agent, a person, the number or the time it was made for, the server that was removed or is
 * not for its project any more, or the server itself, which refused to go on.
 */
export const EndReason = Schema.Literals(["agent", "person", "count", "time", "serverRemoved", "serverOff", "refused"]);
export type EndReason = typeof EndReason.Type;

const SubscriptionState = Schema.Union([
  Schema.TaggedStruct("Active", {}),
  Schema.TaggedStruct("Ended", { at: Schema.Finite, reason: EndReason, detail: Schema.NullOr(Schema.String) }),
]);
type SubscriptionState = typeof SubscriptionState.Type;

/** An event of an MCP server, or of Loft, that wakes a thread. */
export const Subscription = Schema.Struct({
  id: SubscriptionId,
  threadId: ThreadId,
  ...NewSubscription.fields,
  by: Schema.Literals(["agent", "person"]),
  state: SubscriptionState,
  /** How many events have come. */
  events: Schema.Int,
  lastEventAt: Schema.NullOr(Schema.Finite),
  /** Why nothing can come from the server, once it has been so for a while. It is tried again all the time. */
  problem: Schema.NullOr(Schema.Struct({ message: Schema.String, since: Schema.Finite })),
  createdAt: Schema.Finite,
});
export type Subscription = typeof Subscription.Type;

/** A server that a thread may use, or Loft, and what one can hear of there. All but its name is the server's word. */
export const EventSource = Schema.Struct({
  server: SourceName,
  events: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      description: Schema.String,
      /** JSON Schema of the arguments. */
      inputSchema: Schema.Record(Schema.String, Schema.Json),
    }),
  ),
  /** Why it did not say. */
  problem: Schema.NullOr(Schema.String),
});
export type EventSource = typeof EventSource.Type;
