import type { TelegramBotApi } from "@effect/chat-telegram/TelegramBotApi";
import type { File } from "effect/chat/ChatAdapter";
import { ChatError, PlatformUnavailable } from "effect/chat/ChatError";
import type { ReplyTo } from "effect/chat/ChatMessage";
import type { ChatThread } from "effect/chat/ChatThread";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { PLUGIN } from "../Bot.ts";
import { plainOf } from "./plain.ts";
import { placeOf } from "./places.ts";

// The library puts files into a rich message, where a picture is a document and older apps show nothing. So they go as
// people send them: a photo, a document, or an album of either. Telegram takes no album of both.

const PHOTOS = new Set(["image/jpeg", "image/png", "image/webp"]);
/** What Telegram takes as a photo. A larger one is a document. */
const LARGEST_PHOTO = 10 * 1024 * 1024;
const MOST_IN_ALBUM = 10;
const LONGEST_CAPTION = 1024;

const isPhoto = ({ contentType, content }: File): boolean => PHOTOS.has(contentType) && content.length <= LARGEST_PHOTO;

/** Photos in albums of their own, and those first that the first file is of. */
export const albumsOf = (files: ReadonlyArray<File>): ReadonlyArray<ReadonlyArray<File>> => {
  const photos = files.filter(isPhoto);
  const others = files.filter((file) => !isPhoto(file));
  const inOrder = files.slice(0, 1).some(isPhoto) ? [photos, others] : [others, photos];
  return inOrder.flatMap((some) => Arr.chunksOf(some, MOST_IN_ALBUM));
};

const Message = Schema.Struct({ message_id: Schema.Int, date: Schema.Int });
const decode = Schema.decodeUnknownOption(Schema.Union([Message, Schema.NonEmptyArray(Message)]));

/** What people send; nothing for what only a rich message can be: both kinds at once, or a long text beside them. */
export const filed = (files: ReadonlyArray<File>, markdown: string) => {
  const caption = markdown.trim() === "" ? { text: "", entities: [] } : plainOf(markdown);
  const isAlbum = files.length > 0 && albumsOf(files).length === 1;
  return isAlbum && caption !== undefined && caption.text.length <= LONGEST_CAPTION ? { files, caption } : undefined;
};
type Filed = NonNullable<ReturnType<typeof filed>>;

/** Sends them as one message, or as one album, which is known by its first. */
export const sendFiles = Effect.fnUntraced(function* (
  api: TelegramBotApi["Service"],
  thread: ChatThread,
  { files, caption }: Filed,
  replyTo: ReplyTo | undefined,
) {
  const place = placeOf(thread);
  const to = {
    chat_id: Number(place?.chatId),
    ...(place?.topicId === undefined ? {} : { message_thread_id: Number(place.topicId) }),
    ...(replyTo === undefined
      ? {}
      : { reply_parameters: { message_id: Number(replyTo.messageId), allow_sending_without_reply: false } }),
  };
  const said = caption.text === "" ? {} : { caption: caption.text, caption_entities: caption.entities };
  const sendAs = Effect.fnUntraced(function* (kind: "photo" | "document") {
    const parts = files.map((file, index) => ({ field: `f${index + 1}`, file }));
    const [method, params] =
      files.length === 1
        ? [kind === "photo" ? "sendPhoto" : "sendDocument", { ...said, [kind]: "attach://f1" }]
        : [
            "sendMediaGroup",
            {
              media: parts.map(({ field }, index) => ({
                type: kind,
                media: `attach://${field}`,
                ...(index === 0 ? said : {}),
              })),
            },
          ];
    return yield* api.call(method, { ...to, ...params }, { write: true, files: parts });
  });
  const areDocuments = sendAs("document");
  const answer = yield* files.every(isPhoto)
    ? // Such as one that is far too long for its width.
      Effect.catchIf(
        sendAs("photo"),
        ({ reason }) => reason._tag === "InvalidRequest",
        () => areDocuments,
      )
    : areDocuments;
  return yield* Option.match(decode(answer), {
    onNone: () =>
      new ChatError({
        platform: PLUGIN,
        op: "post",
        reason: new PlatformUnavailable({ retry: "uncertain" }),
      }),
    onSome: (sent) => {
      const [{ message_id: id, date }] = "message_id" in sent ? [sent] : sent;
      return Effect.succeed({ id: String(id), timestamp: DateTime.makeUnsafe(date * 1000) });
    },
  });
});
