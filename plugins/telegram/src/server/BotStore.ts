import type { ConnectionRows } from "@loft/plugin-chat/contract/connectionRows";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { TelegramBot } from "../Bot.ts";
import type { BotId } from "../Bot.ts";
import type { BotAccount } from "./telegram.ts";

/** One as the server has it. */
export const StoredBot = Schema.Struct({
  ...TelegramBot.fields,
  /** Goes up whenever a person has changed something. */
  version: Schema.Int,
  isHeard: Schema.Boolean,
  needsPerson: Schema.Boolean,
});
export type StoredBot = typeof StoredBot.Type;

/** What a person has said of one, and Telegram of its account. */
export interface WrittenBot extends Pick<
  StoredBot,
  "id" | "accountId" | "username" | "name" | "zoneId" | "token" | "keptDays" | "hearsMentions"
> {
  /** The one that it takes the place of; none of a new one. */
  readonly version: number | null;
}

/** The table `bots`: it asks nobody. */
export class BotStore extends Context.Service<
  BotStore,
  ConnectionRows & {
    /** The oldest first. One is heard only while a server has it. */
    readonly list: Effect.Effect<ReadonlyArray<StoredBot>>;
    /** Answers with what there is then; nothing if somebody else changed, added or removed it meanwhile. */
    readonly write: (bot: WrittenBot) => Effect.Effect<StoredBot | undefined>;
    /** What Telegram says of it now. */
    readonly setAccount: (id: BotId, account: Pick<BotAccount, "username" | "hearsMentions">) => Effect.Effect<void>;
  }
>()("telegram/BotStore") {}
