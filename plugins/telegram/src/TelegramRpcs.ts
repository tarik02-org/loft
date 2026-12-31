import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { BotGroup, BotId, SaveBot, TelegramBot, TelegramProblem } from "./Bot.ts";

/** What the app asks of the plugin. It never gets the token of a bot. */
export class TelegramRpcs extends RpcGroup.make(
  Rpc.make("bots", { success: Schema.Array(TelegramBot) }),
  /** Asks Telegram first whose the token is. */
  Rpc.make("save", { payload: SaveBot, success: TelegramBot, error: TelegramProblem }),
  /** The bot stays in Telegram: who made it deletes it there. */
  Rpc.make("remove", { payload: { id: BotId } }),
  Rpc.make("groups", { payload: { id: BotId }, success: Schema.Array(BotGroup) }),
  /** All that Loft has kept of a group so far. */
  Rpc.make("forget", { payload: { id: BotId, chatId: Schema.String } }),
) {}
