import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { BotGroup, BotId } from "../Bot.ts";

export const StoredGroup = Schema.Struct({ chatId: Schema.String, name: Schema.String, isKept: Schema.Boolean });
export type StoredGroup = typeof StoredGroup.Type;

export interface MovedGroup {
  readonly from: string;
  readonly to: string;
}

/** The table `groups`: those that bots are in, and which of them the person has allowed. */
export class GroupStore extends Context.Service<
  GroupStore,
  {
    /** In the order in which the bot came to them. */
    readonly list: (bot: BotId) => Effect.Effect<ReadonlyArray<StoredGroup>>;
    /** It is there now, by this name. One that is new is not kept. */
    readonly put: (bot: BotId, group: Pick<StoredGroup, "chatId" | "name">) => Effect.Effect<void>;
    /** One has another ID. What of it is there by that already stays, and so does what the person has allowed. */
    readonly move: (bot: BotId, group: MovedGroup) => Effect.Effect<void>;
    readonly remove: (bot: BotId, chatId: string) => Effect.Effect<void>;
    readonly allow: (bot: BotId, chatId: string, isAllowed: boolean) => Effect.Effect<void>;
    /** For the settings: by their names, with how much of each there is. */
    readonly shown: (bot: BotId) => Effect.Effect<ReadonlyArray<BotGroup>>;
    /** All that was said there. */
    readonly forget: (bot: BotId, chatId: string) => Effect.Effect<void>;
  }
>()("telegram/GroupStore") {}
