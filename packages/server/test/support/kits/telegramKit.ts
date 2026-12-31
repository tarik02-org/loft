import { OWN_STORE } from "@loft/domain/Credential";
import { NO_ZONE } from "@loft/domain/Zones";
import { Bots } from "@loft/plugin-telegram/server/Bots";
import { makeTelegramPlugin } from "@loft/plugin-telegram/server/plugin";
import { startTelegram, TOKEN } from "@loft/plugin-telegram/testing/fakeTelegram";
import type { FakeTelegram } from "@loft/plugin-telegram/testing/fakeTelegram";
import type { Plugin } from "@loft/plugin/Plugin";
import type { SaveBot } from "@loft/plugin-telegram/Bot";
import * as Effect from "effect/Effect";

import { makeKeychain } from "../../../src/keychain/keychain.ts";
import { lettingOut } from "../lettingOut.ts";
import { makeChats } from "./plainChats.ts";

interface TelegramKit {
  readonly telegram: FakeTelegram;
  readonly chats: Omit<ReturnType<typeof makeChats>, "plugin">;
  readonly plugins: ReadonlyArray<Plugin>;
  readonly bots: Effect.Effect<Bots["Service"]>;
}
/** A made-up Telegram, with a server's plugins for it. */
export const makeTelegramKit = Effect.gen(function* () {
  const telegram = yield* startTelegram();
  const chats = makeChats();
  const telegramPlugin = makeTelegramPlugin(telegram.origin);
  const app = lettingOut([telegramPlugin], Bots, "telegrams");
  const kit: TelegramKit = {
    telegram,
    chats,
    plugins: [chats.plugin, telegramPlugin, app.plugin],
    bots: app.services,
  };
  return kit;
});

let made = 0;
/** What a person fills in for a bot. */
export const wantedBot = Effect.fnUntraced(function* (zoneId: SaveBot["zoneId"], value = TOKEN) {
  made += 1;
  const token = yield* (yield* makeKeychain()).create({
    store: OWN_STORE,
    name: `telegram-${made}`,
    description: "",
    zones: NO_ZONE,
    value: { _tag: "Secret", value },
  });
  const wanted: SaveBot = { id: null, zoneId, token, keptDays: 90 };
  return wanted;
});
