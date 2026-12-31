import { CredentialRef } from "@loft/domain/Credential";
import { ZoneId } from "@loft/domain/Zone";
import { ConnectionId } from "@loft/plugin-chat/contract/Chat";
import * as Schema from "effect/Schema";

export const PLUGIN = "telegram";

export const BotId = Schema.String.pipe(Schema.brand("telegram/BotId"));
export type BotId = typeof BotId.Type;

/** For how many days Loft keeps what the bot hears and says, as Telegram does not tell it again; `null` for good. */
const KeptDays = Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3650 })));
export const KEPT_AT_FIRST = 90;

/** A bot of Telegram that Loft speaks as, as people see it. */
export const TelegramBot = Schema.Struct({
  id: BotId,
  /** Telegram's own ID of it. */
  accountId: Schema.String,
  /** `@loft_bot`, without the sign. */
  username: Schema.String,
  name: Schema.String,
  /** What is begun from there is in this zone. */
  zoneId: ZoneId,
  token: CredentialRef,
  keptDays: KeptDays,
  /** Whether it hears who names it in a group. Otherwise Telegram gives it only replies to it. */
  hearsMentions: Schema.Boolean,
  /** What a person has to do something about. */
  problem: Schema.NullOr(Schema.String),
});
export type TelegramBot = typeof TelegramBot.Type;

/** What chats call it, by which its row in the settings is known too. */
export const connectionOf = ({ accountId }: Pick<TelegramBot, "accountId">) =>
  ConnectionId.make(`${PLUGIN}:${accountId}`);

export const SaveBot = Schema.Struct({
  /** The one that is changed; a new one without it. */
  id: Schema.NullOr(BotId),
  zoneId: ZoneId,
  token: CredentialRef,
  keptDays: KeptDays,
});
export type SaveBot = typeof SaveBot.Type;

/** A group that the bot is in. */
export const BotGroup = Schema.Struct({
  chatId: Schema.String,
  name: Schema.String,
  /** How many messages of it Loft has. */
  kept: Schema.Int,
});
export type BotGroup = typeof BotGroup.Type;

/** Why it cannot be done, in words for a person. */
export class TelegramProblem extends Schema.TaggedError<TelegramProblem>()("TelegramProblem", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}
