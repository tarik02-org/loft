import { mentionsSelf } from "effect/chat/ChatMessage";
import type { ChatMessage } from "effect/chat/ChatMessage";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type { ChatConnection } from "../contract/Connections.ts";
import type { Bringing, Content } from "./bringing.ts";
import { titleOf } from "./bringing.ts";
import type { Quote } from "./earlier.ts";
import { ofLoft } from "./ownLines.ts";

/** In a channel nobody can tell where the talk began that somebody points at. */
export const MOST_IN_CHANNEL = 10;

const isEmpty = ({ text, attachmentIds }: Content) => text === "" && attachmentIds.length === 0;

/** With one person alone there is nothing to call the bot to, so there an empty message is none. */
export const isPointing = (message: ChatMessage, content: Content, isDirect: boolean) =>
  !isDirect && isEmpty(content) && mentionsSelf(message);

type Pointed = Pick<Bringing, "content" | "before" | "title">;

/**
 * What somebody asks who calls the bot without a word: what stands in the message that they answer, or above. Their own
 * message is their request as it is. That of somebody else stays a quotation, and that it is meant is said in words of
 * Loft, without any of theirs: a name is of their choosing too.
 */
export const pointedAt = Effect.fnUntraced(function* <E>(
  connection: ChatConnection,
  message: ChatMessage,
  above: ReadonlyArray<Quote>,
  contentOf: (connection: ChatConnection, message: ChatMessage) => Effect.Effect<Content, E>,
) {
  const { adapter, who } = connection;
  const target =
    message.replyTo === undefined
      ? undefined
      : yield* adapter.fetchMessage(message.thread, message.replyTo.messageId).pipe(
          Effect.tapError((error) => Effect.logWarning("What a mention answers was not read", { error })),
          Effect.orElseSucceed(() => undefined),
        );
  const content = target === undefined ? undefined : yield* contentOf(connection, target);
  if (target === undefined || content === undefined || isEmpty(content)) {
    const text =
      above.length === 0
        ? "(You were mentioned without words.)"
        : "(You were mentioned without words, for what stands above: that is the request.)";
    return { content: { text, attachmentIds: [] }, before: above, title: titleOf(above.at(-1)?.text ?? "") };
  }
  if (target.author.id === message.author.id) {
    return { content, before: above.filter(({ messageId }) => messageId !== target.id) } satisfies Pointed;
  }
  const { text, attachmentIds, files = [], forwarded } = content;
  const quote: Quote = {
    writer: target.author.isSelf ? ofLoft(connection) : (yield* who(target.author.id)).known,
    text,
    messageId: target.id,
    at: DateTime.toEpochMillis(target.timestamp),
    ...(forwarded === undefined ? {} : { forwarded }),
    ...(files.length === 0 ? {} : { files }),
  };
  // What is not among those above, the thread has had before them.
  const before = above.some(({ messageId }) => messageId === target.id)
    ? above.map((one) => (one.messageId === target.id ? quote : one))
    : [quote, ...above];
  const which = before.length === 1 ? "the message above" : `message ${before.indexOf(quote) + 1} of those above`;
  return {
    content: { text: `(You were mentioned without words, in answer to ${which}: that is the request.)`, attachmentIds },
    before,
    title: titleOf(text),
  } satisfies Pointed;
});
