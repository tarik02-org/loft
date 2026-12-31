import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

import type { BotId, SaveBot, TelegramBot, TelegramProblem } from "../Bot.ts";
import type { StoredBot } from "./BotStore.ts";
import type { BotAccount } from "./telegram.ts";
import type { Trouble } from "./trouble.ts";

/** The bots of Telegram that Loft speaks as. */
export class Bots extends Context.Service<
  Bots,
  {
    readonly list: Effect.Effect<ReadonlyArray<StoredBot>>;
    /** All of them, now and whenever something of them has changed, also by another server. */
    readonly changes: Stream.Stream<ReadonlyArray<StoredBot>>;
    readonly shown: Effect.Effect<ReadonlyArray<TelegramBot>>;
    readonly save: (wanted: SaveBot) => Effect.Effect<TelegramBot, TelegramProblem>;
    readonly remove: (id: BotId) => Effect.Effect<void>;

    readonly heard: (id: BotId) => Effect.Effect<void>;
    readonly notHeard: (id: BotId, why: Trouble) => Effect.Effect<void>;
    /** What Telegram says of it now: its owner may have changed that there. */
    readonly isNow: (id: BotId, account: BotAccount) => Effect.Effect<void>;
  }
>()("telegram/Bots") {}
