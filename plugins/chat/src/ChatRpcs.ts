import { NotFound, Rejected } from "@loft/domain/error";
import type { SentAgain } from "@loft/domain/sentAgain";
import { ThreadId } from "@loft/domain/Thread";
import { Known as Someone } from "@loft/domain/Who";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { ConnectionId, LinkCode, PersonKind, ShownConnection } from "./contract/Chat.ts";
import { About, Fields, Rule } from "./rules.ts";

const one = { connectionId: ConnectionId };

/** A place or somebody that a rule can be about, by the name that the service has for it. */
export const Known = Schema.Struct({
  about: About,
  name: Schema.String,
  /** Of somebody, if they have written since Loft asks for it. */
  kind: Schema.NullOr(PersonKind),
});
export type Known = typeof Known.Type;
export const Rules = Schema.Struct({
  rules: Schema.Array(Rule),
  known: Schema.Array(Known),
  /** Threads that somebody has written to from there lately, each with the channel, the last one first. */
  threads: Schema.Array(Schema.Struct({ place: Schema.String, threadId: ThreadId })),
});
export type Rules = typeof Rules.Type;

/** A message in a service: who wrote it, or `null` for the person, and where it opens. */
const ShownMessage = Schema.Struct({ by: Schema.NullOr(Schema.String), url: Schema.NullOr(Schema.String) });
export type ShownMessage = typeof ShownMessage.Type;
export const ShownReply = Schema.Struct({
  /** Of the message that it is in, and its number there from 0 on. */
  position: Schema.Int,
  nth: Schema.Int,
  state: Schema.Literals(["writing", "waiting", "sent", "refused", "failed"]),
  /** Why it was not sent. */
  reason: Schema.NullOr(Schema.String),
  /** The message that it is an answer to. */
  on: Schema.NullOr(ShownMessage),
  /** Those that it passes on. */
  forwarded: Schema.Array(ShownMessage),
});
export type ShownReply = typeof ShownReply.Type;
/** What became of what an agent said to places, for the thread that shows it. */
export const ShownReplies = Schema.Struct({
  /** Also those that go to another thread by now. */
  places: Schema.Array(Schema.Struct({ name: Schema.String, called: Schema.String, isGone: Schema.Boolean })),
  replies: Schema.Array(ShownReply),
  /** `sentAs` of the messages that got no answer. */
  silences: Schema.Array(Schema.String),
  /** The same of those that their writers have changed since. */
  edited: Schema.Array(Schema.String),
});
export type ShownReplies = typeof ShownReplies.Type;

/** Whom an agent mentions in what it says to a place. */
export const ShownMention = Schema.Struct({
  /** What they are called there, or the ID that the agent wrote. */
  name: Schema.String,
  /** None if nobody has written there by this ID, and so nobody was called. */
  who: Schema.NullOr(Someone),
});
export type ShownMention = typeof ShownMention.Type;

/** Where else what a thread asks goes than to itself. */
export const ShownAsks = Schema.Struct({
  connectionId: ConnectionId,
  /** What people call it; none for the person's own chat with the bot. */
  place: Schema.NullOr(Schema.String),
  /** The thread whose work it is, if that is another one. */
  from: Schema.NullOr(ThreadId),
});
export type ShownAsks = typeof ShownAsks.Type;

export class ChatRpcs extends RpcGroup.make(
  Rpc.make("list", { success: Schema.Array(ShownConnection) }),
  /** Another code takes the place of the one before. It is only for a person: a script could link an account of others. */
  Rpc.make("link", { payload: one, success: LinkCode, error: Schema.Union([NotFound, Rejected]) }),
  /** What holds there, and whom and what a rule can be about: those who have written to the bot, and where. */
  Rpc.make("rules", { payload: one, success: Rules }),
  /** Takes the place of the one about the same. One that says nothing is gone. It is only for a person, as `link` is. */
  Rpc.make("saveRule", { payload: { ...one, ...Rule.fields }, error: Schema.Union([NotFound, Rejected]) }),
  /** Whom the bot listens to in a group. All else that is said of the group stays. It is only for a person. */
  Rpc.make("listen", {
    payload: { ...one, place: Schema.String, to: Fields.fields.listensTo },
    error: Schema.Union([NotFound, Rejected]),
  }),
  Rpc.make("replies", { payload: { threadId: ThreadId }, success: ShownReplies }),
  Rpc.make("mentioned", {
    payload: { threadId: ThreadId, place: Schema.String, id: Schema.String },
    success: ShownMention,
  }),
  Rpc.make("asks", { payload: { threadId: ThreadId }, success: Schema.NullOr(ShownAsks) }),
  /** Whether a place still goes where it was handed on to, so that it can be taken back. */
  Rpc.make("isHandedOn", { payload: { move: Schema.String }, success: Schema.Boolean }),
  /** Has a place that was handed on go to the thread again where it was. It is only for a person. */
  Rpc.make("takeBack", { payload: { move: Schema.String }, error: Schema.Union([NotFound, Rejected]) }),
  /** From then on nobody there is answered. */
  Rpc.make("unlink", { payload: one }),
) {}

/** Why it does no harm to send each once more. */
export const SENT_AGAIN = {
  list: "read",
  link: "same",
  rules: "read",
  saveRule: "same",
  listen: "same",
  replies: "read",
  mentioned: "read",
  asks: "read",
  isHandedOn: "read",
  // The second time it is refused, as it has gone back.
  takeBack: "once",
  unlink: "gone",
} as const satisfies Record<string, SentAgain>;
