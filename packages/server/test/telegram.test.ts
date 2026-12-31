// @module-tag database
import { waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import { messageOf, MIRA } from "@loft/plugin-telegram/testing/fakeTelegram";
import { expect, layer } from "@effect/vitest";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";

import { makeTelegramKit, wantedBot } from "./support/kits/telegramKit.ts";
import { forFile } from "./support/forFile.ts";
import { zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";

const { telegram, chats, plugins, bots } = await forFile(makeTelegramKit);

// All else is in `plugins/telegram/test`, without a server. Here the plugin stands in a whole one, with its tables, the
// keychain and what Loft gives to plugins.
layer(LoftTest({ plugins }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("hears a message with a bot that a person has added, answers there, and knows both", () =>
    Effect.gen(function* () {
      const { save } = yield* bots;
      yield* save(yield* wantedBot((yield* zone).id));
      const { adapter } = yield* Effect.sync(() => chats.now.connections[0]).pipe(waitForSome("the bot among chats"));
      yield* telegram.happens(messageOf(1, "Ahoy"));
      yield* Effect.sync(() => chats.heard.length).pipe(waitUntil("a message", (count) => count > 0));
      const thread = ChatThread.make("telegram", String(MIRA.id));
      const { id } = yield* adapter.post(thread, { markdown: "Ahoy yourself" });
      const known = yield* Effect.forEach(["1", id], (one) => adapter.fetchMessage(thread, one));
      expect(chats.heard).toMatchObject([{ message: { text: "Ahoy" } }]);
      expect(known.map(({ text }) => text)).toEqual(["Ahoy", "Ahoy yourself"]);
    }),
  );
});
