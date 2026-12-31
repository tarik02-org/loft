import { Keychain } from "@loft/plugin/server/Keychain";
import type { CredentialUser } from "@loft/plugin/server/Keychain";
import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { PLUGIN } from "../Bot.ts";
import { TelegramRpcs } from "../TelegramRpcs.ts";
import { Bots } from "./Bots.ts";
import { BotsLive } from "./BotsLive.ts";
import { BotStoreLive } from "./BotStoreLive.ts";
import { GroupStoreLive } from "./GroupStoreLive.ts";
import { MessageStoreLive } from "./MessageStoreLive.ts";
import { connections } from "./connections.ts";
import { handlers } from "./handlers.ts";
import { migrations, topics } from "./migrations.ts";
import { AT_TELEGRAM, TelegramAddress } from "./telegram.ts";
import { onlyIn } from "@loft/domain/Zones";

const tokens = Keychain.addMade(
  Effect.map(Bots, ({ shown }) => ({
    credentials: Effect.map(shown, (all) =>
      all.map(({ id, username, zoneId, token, problem }): CredentialUser => ({
        credential: token,
        kindName: "Telegram bot",
        name: `@${username}`,
        row: id,
        zones: onlyIn(zoneId),
        problem,
      })),
    ),
  })),
);

/** Telegram at another address is only for tests. */
export const makeTelegramPlugin = (address = AT_TELEGRAM) =>
  ServerPlugin.make({
    id: PLUGIN,
    name: "Telegram",
    description: "Telegram bots that Loft uses. With Chat, you can talk to your agents from there.",
    leaves: "The bots stay in Telegram. Their creator can delete them with @BotFather.",
    tables: { migrations, topics },
    layer: Layer.mergeAll(tokens, connections, Layer.provide(answers(TelegramRpcs), handlers)).pipe(
      Layer.provideMerge(BotsLive),
      Layer.provideMerge(Layer.mergeAll(BotStoreLive, GroupStoreLive, MessageStoreLive)),
      Layer.provideMerge(Layer.succeed(TelegramAddress, address)),
    ),
  });

/** Bots of Telegram. It knows nothing of threads of Loft: what is said there goes to `plugins/chat`. */
export const telegramPlugin = makeTelegramPlugin();

export default telegramPlugin;
