import { ask } from "@loft/database/Store";
import type { Known } from "@loft/domain/Who";
import type { ChatMessage } from "effect/chat/ChatMessage";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { serviceOf } from "../contract/Chat.ts";
import type { ChatConnection } from "../contract/Connections.ts";
import type { ChatStore } from "./ChatStore.ts";
import type { TurnedAway } from "./store/lines.ts";

/** Who wrote what Loft itself has said in a chat. */
export const ofLoft = ({ id, name }: ChatConnection): Known => ({
  service: serviceOf(id),
  place: name,
  id: "loft",
  name: "Loft",
  isBot: true,
});

/**
 * To be done with whatever Loft itself has written somewhere: the bot stands by it, and in the chat with the owner it is
 * known what an answer to it is about.
 */
export const noteLine = Effect.fnUntraced(function* (
  { lines, owners, written }: Pick<ChatStore["Service"], "lines" | "owners" | "written">,
  { id }: Pick<ChatConnection, "id">,
  place: string,
  {
    messageId,
    words,
    turnedAway,
  }: { readonly messageId: string; readonly words: string; readonly turnedAway?: TurnedAway },
) {
  yield* ask(written.add(id, place, [messageId]));
  if ((yield* ask(owners.of(id)))?.direct !== place) {
    return;
  }
  yield* ask(lines.add(id, { messageId, words, ...(turnedAway === undefined ? {} : { turnedAway }) }));
});

/** So many messages stand above one at most, for the line that all of them are below. */
const MOST_ABOVE = 50;

/** The line of Loft that a message in the chat with the owner answers: it names that one, or is the first below it. */
export const lineAnswered = Effect.fnUntraced(function* (
  { lines }: Pick<ChatStore["Service"], "lines">,
  { id, adapter }: ChatConnection,
  { replyTo, thread, id: messageId }: ChatMessage,
  /** Whether the place is a new one, below something in the chat. */
  isNewPlace: boolean,
) {
  if (replyTo !== undefined) {
    return yield* ask(lines.among(id, [replyTo.messageId]));
  }
  if (!isNewPlace || !adapter.descriptor.capabilities.has("history")) {
    return undefined;
  }
  const above = yield* adapter.history(thread, { direction: "backward", from: messageId }).pipe(
    Stream.take(MOST_ABOVE),
    Stream.filter(({ author }) => author.isSelf),
    Stream.map((one) => one.id),
    Stream.runCollect,
    Effect.orElseSucceed(() => []),
  );
  return yield* ask(lines.among(id, above));
});
