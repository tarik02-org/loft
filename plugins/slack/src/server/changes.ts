import * as SlackChat from "@effect/chat-slack/SlackChat";
import type { MessageCreated } from "effect/chat/ChatEvent";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const Message = Schema.Record(Schema.String, Schema.Json);
const decodeObject = Schema.decodeUnknownOption(Message);
const Changed = Schema.Struct({
  event: Schema.Struct({
    type: Schema.Literal("message"),
    subtype: Schema.Literals(["message_changed", "message_deleted"]),
    channel: Schema.String,
    channel_type: Schema.optionalKey(Schema.String),
    message: Schema.optionalKey(Message),
    previous_message: Schema.optionalKey(Message),
  }),
});
const decodeChanged = Schema.decodeUnknownOption(Changed);
const isEdited = Schema.is(Schema.Struct({ edited: Schema.Struct({ ts: Schema.String }) }));

export interface Change {
  readonly event: MessageCreated;
  /** When it got its new words; nothing of one that was deleted. */
  readonly at: string | undefined;
}

/**
 * What became of a message that somebody had sent, which the library passes over. Slack also says that one was changed
 * where it only shows a link in it, or an answer below it: then its words are the same.
 */
export function changeIn(envelope: Schema.Json, self: Parameters<typeof SlackChat.normalize>[1]): Change | undefined {
  const { event } = Option.getOrUndefined(decodeChanged(envelope)) ?? {};
  const around = Option.getOrUndefined(decodeObject(envelope));
  if (event === undefined || around === undefined) {
    return undefined;
  }
  const { message, previous_message: before, channel, channel_type: kind } = event;
  // One with answers below it stays as a stone that says that it was there.
  const isGone = event.subtype === "message_deleted" || message?.["subtype"] === "tombstone";
  const said = isGone ? before : message;
  if (said === undefined || (!isGone && (!isEdited(said) || said["text"] === before?.["text"]))) {
    return undefined;
  }
  const sent = { ...said, type: "message", channel, ...(kind === undefined ? {} : { channel_type: kind }) };
  const whole = { ...around, event: sent };
  const created = SlackChat.normalize(whole, self).find((one) => one._tag === "MessageCreated");
  return created === undefined || created.message.author.isSelf
    ? undefined
    : { event: created, at: !isGone && isEdited(said) ? said.edited.ts : undefined };
}
