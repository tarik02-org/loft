import type { TelegramBotApi } from "@effect/chat-telegram/TelegramBotApi";
import type { ChatMessage } from "effect/chat/ChatMessage";
import type { ChatThread } from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { isFromBefore, placeOf } from "./places.ts";

const Album = Schema.Struct({ album: Schema.Array(Schema.String) });
const asAlbum = Schema.decodeUnknownOption(Album);

/** With the IDs of all messages of an album, which is one message for Loft, beside what Telegram says of it. */
export const withAlbum = (raw: Schema.Json, ids: ReadonlyArray<string>): Schema.Json =>
  typeof raw === "object" && raw !== null && !Array.isArray(raw) ? Object.assign({}, raw, { album: ids }) : raw;

const asIds = Schema.decodeUnknownOption(Schema.Array(Schema.Struct({ message_id: Schema.Int })));

/** Has Telegram forward a message, an album as one. It leaves out what may not be forwarded, and says nothing of that. */
export const forwardWith = Effect.fnUntraced(function* (
  api: TelegramBotApi["Service"],
  message: ChatMessage,
  to: ChatThread,
) {
  const [from, there] = [placeOf(message.thread), placeOf(to)];
  // Loft quotes one that Telegram has no more.
  if (from === undefined || there === undefined || isFromBefore(message.id)) {
    return [];
  }
  const ids = Option.match(asAlbum(message.raw), { onNone: () => [message.id], onSome: ({ album }) => album });
  const answer = yield* api.call(
    "forwardMessages",
    {
      chat_id: Number(there.chatId),
      ...(there.topicId === undefined ? {} : { message_thread_id: Number(there.topicId) }),
      from_chat_id: Number(from.chatId),
      message_ids: ids.map(Number).toSorted((one, other) => one - other),
    },
    { write: true },
  );
  return Option.getOrElse(asIds(answer), () => []).map(({ message_id: id }) => String(id));
});
