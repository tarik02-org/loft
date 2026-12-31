import type { ChatMessage } from "effect/chat/ChatMessage";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { allIn, fieldsOf, textIn } from "./fields.ts";
import type { Fields } from "./fields.ts";
import type { Written } from "./showing.ts";

// A message that somebody shares comes within theirs, among its `attachments`. What Slack says of the fields there:
//
// - Its documents have `text`, `fallback`, `author_name` and `ts`:
//   https://docs.slack.dev/legacy/legacy-messaging/legacy-secondary-message-attachments
// - The types of its own kits have `author_id`, `bot_id`, `channel_name`, `from_url` and `files` too:
//   https://github.com/slackapi/node-slack-sdk/blob/main/packages/web-api/src/types/response/ConversationsHistoryResponse.ts
// - `is_share` is only in what Slack sends: https://github.com/slackapi/slack-skills-plugin/issues/149
// - `message_blocks` has the blocks of the message, among those types. The `text` of an app's message may be empty then.

const asSize = Schema.decodeUnknownOption(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)));

/** Slack's times are seconds with a number behind them, `1789143307.754349`. */
const timeOf = (value: unknown): number | undefined => {
  const seconds = Number(value ?? undefined);
  return Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds * 1000) : undefined;
};

const fileOf = (fields: Fields): ChatMessage["attachments"] => {
  const [id, name, contentType] = ["id", "name", "mimetype"].map((one) => textIn(fields, one));
  const size = Option.getOrUndefined(asSize(fields["size"]));
  return id === undefined
    ? []
    : [
        {
          id,
          ...(name === undefined ? {} : { name }),
          ...(contentType === undefined ? {} : { contentType }),
          ...(size === undefined ? {} : { size }),
        },
      ];
};

export const isShare = (attachment: Fields): boolean => attachment["is_share"] === true;

/** Whether it is from elsewhere: a message that was shared, or what Slack unfolds of a link. */
export const isFromElsewhere = (attachment: Fields): boolean =>
  isShare(attachment) || textIn(attachment, "from_url") !== undefined;

/**
 * The message that somebody has shared with their own. A link that Slack unfolds by itself looks the same but for
 * `is_share`, and is none: whoever wrote it has only named a place.
 */
export const sharedIn = (raw: unknown) => {
  const shared = allIn(fieldsOf(raw)["attachments"]).find(isShare);
  if (shared === undefined) {
    return undefined;
  }
  const url = textIn(shared, "from_url");
  const text = textIn(shared, "text");
  // Whose it is and where it stands is known beside it, and the fallback says that and the text once more.
  const { text: _text, author_name: _name, footer: _footer, fallback, ...more } = shared;
  const written: Written = {
    text: text ?? "",
    attachments: [text === undefined ? { ...more, fallback } : more],
    // Slack does not always say whether it is of an app.
    isOfPerson: false,
  };
  return {
    written,
    /** Of an account, or of an app without one. */
    authorId: textIn(shared, "author_id") ?? textIn(shared, "bot_id"),
    authorName: textIn(shared, "author_name"),
    /** Slack leaves it out where whoever reads it is not in the channel. */
    channel: textIn(shared, "channel_name"),
    url: url?.startsWith("https://") === true ? url : undefined,
    at: timeOf(shared["ts"]),
    files: allIn(shared["files"]).flatMap(fileOf),
  };
};
