import type { Reacting } from "@loft/plugin-chat/contract/Connections";
import * as Effect from "effect/Effect";

import { placeOf } from "./places.ts";
import type { AskTelegram } from "./telegram.ts";

/** All that a bot can put on a message. A group may allow fewer, which only an attempt tells. */
const KINDS =
  "👍 👎 ❤ 🔥 🥰 👏 😁 🤔 🤯 😱 🤬 😢 🎉 🤩 🤮 💩 🙏 👌 🕊 🤡 🥱 🥴 😍 🐳 ❤‍🔥 🌚 🌭 💯 🤣 ⚡ 🍌 🏆 💔 🤨 😐 🍓 🍾 💋 🖕 😈 😴 😭 🤓 👻 👨‍💻 👀 🎃 🙈 😇 😨 🤝 ✍ 🤗 🫡 🎅 🎄 ☃ 💅 🤪 🗿 🆒 💘 🙉 🦄 😘 💊 🙊 😎 👾 🤷‍♂ 🤷 🤷‍♀ 😡";

/** As Telegram writes them: without the sign that has one drawn in colours. */
const plain = (emoji: string): string => emoji.replaceAll("\uFE0F", "");

/** Puts reactions on messages in Telegram: a bot has one on each at most, and another one takes its place. */
export const reactingWith = (telegram: AskTelegram): Reacting => ({
  kinds: `one on a message at most, and only these, of which a group may allow fewer: ${KINDS}`,
  set: (thread, messageId, { emoji, isBack }) =>
    Effect.flatMap(telegram, ({ api }) =>
      Effect.asVoid(
        api.call("setMessageReaction", {
          chat_id: placeOf(thread)?.chatId ?? "",
          message_id: Number(messageId),
          reaction: isBack ? [] : [{ type: "emoji", emoji: plain(emoji) }],
        }),
      ),
    ),
});
