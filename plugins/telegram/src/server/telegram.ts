import type { CredentialRef } from "@loft/domain/Credential";
import { Keychain } from "@loft/plugin/server/Keychain";
import * as TelegramBotApi from "@effect/chat-telegram/TelegramBotApi";
import * as TelegramChat from "@effect/chat-telegram/TelegramChat";
import * as Chat from "effect/chat/Chat";
import { Registry } from "effect/chat/ChatAdapter";
import { ChatError, InvalidResponse, Unauthenticated } from "effect/chat/ChatError";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { PLUGIN } from "../Bot.ts";
import { draftsOnly } from "./drafting.ts";
import { plainly } from "./plain.ts";
import { withQuotes } from "./quoting.ts";

/** Where Telegram is asked. Tests have one of their own at another address. */
export class TelegramAddress extends Context.Service<TelegramAddress, string>()("telegram/TelegramAddress") {}
export const AT_TELEGRAM = TelegramBotApi.defaultApiUrl;

/** Speaks to Telegram with a token. Nothing is asked by that alone. */
export const telegramWith = Effect.fnUntraced(function* (token: Redacted.Redacted) {
  const library = TelegramChat.layer({
    token,
    apiUrl: yield* TelegramAddress,
    // The library has tried them less than all else.
    unverified: { files: true, buttons: true },
  });
  // What is provided last changes a request first: a draft or a quotation is made of what the library sends.
  const speaking = library.pipe(Layer.provideMerge(Chat.layer), Layer.provide(plainly));
  const services = yield* Layer.build(speaking.pipe(Layer.provide(withQuotes)));
  const drafting = yield* Layer.build(speaking.pipe(Layer.provide(draftsOnly)));
  return {
    chat: Context.get(services, TelegramChat.TelegramChat),
    api: Context.get(services, TelegramBotApi.TelegramBotApi),
    adapter: yield* Context.get(services, Registry).get(PLUGIN),
    /** Only for `draft`. */
    drafts: yield* Context.get(drafting, Registry).get(PLUGIN),
  };
});
export type Telegram = Effect.Success<ReturnType<typeof telegramWith>>;

/** That a credential cannot be read is as if Telegram did not know its token: a person has to give another one. */
export const CREDENTIAL = "credential";

/** The same with a token of the keychain, which is read each time: a person may have given another one since. */
export const makeTelegram = Effect.fnUntraced(function* (ref: CredentialRef) {
  const { read } = yield* Keychain;
  const around = yield* Effect.context<Effect.Services<ReturnType<typeof telegramWith>>>();
  let known: { readonly token: string; readonly telegram: Telegram } | undefined;
  const current = Effect.gen(function* () {
    const { token } = yield* Effect.catchTag(
      read(ref),
      "CredentialMissing",
      ({ message }) =>
        new ChatError({
          platform: PLUGIN,
          op: "token",
          reason: new Unauthenticated({ detail: `${CREDENTIAL}: ${message}` }),
        }),
    );
    const value = Redacted.value(token);
    if (known?.token !== value) {
      known = { token: value, telegram: yield* Effect.provideContext(telegramWith(token), around) };
    }
    return known.telegram;
  });
  return { current };
});
export type AskTelegram = Effect.Success<ReturnType<typeof makeTelegram>>["current"];

const Me = Schema.Struct({
  id: Schema.Int,
  is_bot: Schema.Literal(true),
  username: Schema.String,
  first_name: Schema.String,
  can_read_all_group_messages: Schema.optionalKey(Schema.Boolean),
});
const decodeMe = Schema.decodeUnknownEffect(Me);
const decodeWebhook = Schema.decodeUnknownEffect(Schema.Struct({ url: Schema.String }));

export const unreadable = (op: string) =>
  new ChatError({ platform: PLUGIN, op, reason: new InvalidResponse({ detail: "unreadable_response" }) });

/** Who the bot is, by the word of Telegram. */
export const whoIsBot = ({ api }: Telegram) =>
  Effect.map(
    Effect.flatMap(api.call("getMe"), (answer) =>
      Effect.catchTag(decodeMe(answer), "SchemaError", () => unreadable("getMe")),
    ),
    ({ id, username, first_name: name, can_read_all_group_messages: hearsMentions = false }) => ({
      accountId: String(id),
      username,
      name,
      hearsMentions,
    }),
  );
export type BotAccount = Effect.Success<ReturnType<typeof whoIsBot>>;

/** Where Telegram sends what the bot hears, if somebody has said so. Nobody can ask for it then. */
export const webhookOf = ({ api }: Telegram) =>
  Effect.map(
    Effect.flatMap(api.call("getWebhookInfo"), (answer) =>
      Effect.catchTag(decodeWebhook(answer), "SchemaError", () => unreadable("getWebhookInfo")),
    ),
    ({ url }) => (url === "" ? undefined : URL.canParse(url) ? new URL(url).host : url),
  );
