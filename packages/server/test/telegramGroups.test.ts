// @module-tag database
import { waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import {
  ANNA,
  CREW,
  CREW_NOW,
  joinedOf,
  mentionIn,
  messageOf,
  startTelegram,
  USERNAME,
} from "@loft/plugin-telegram/testing/fakeTelegram";
import { Bots } from "@loft/plugin-telegram/server/Bots";
import { makeTelegramPlugin } from "@loft/plugin-telegram/server/plugin";
import { ConnectionId } from "@loft/plugin-chat/contract/Chat";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Threads } from "../src/threads/Threads.ts";
import { chats, chatStore, WITH_CHAT } from "./support/kits/chatKit.ts";
import { wantedBot } from "./support/kits/telegramKit.ts";
import { forFile } from "./support/forFile.ts";
import { lettingOut } from "./support/lettingOut.ts";
import { thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";

const telegram = await forFile(startTelegram());
const telegramPlugin = makeTelegramPlugin(telegram.origin);
const app = lettingOut([telegramPlugin], Bots, "telegrams");
const plugins = [...WITH_CHAT, telegramPlugin, app.plugin];

const placeOf = ({ id }: { readonly id: number }) => `telegram:${id}`;
const inGroup = (id: number, words: string, chat: object, more: object = {}) => {
  const text = `@${USERNAME} ${words}`;
  return messageOf(id, text, { chat, from: ANNA, ...mentionIn(text), ...more });
};
/** What the person has said of a group, and what the agent there was told. */
const heardIn = Effect.fnUntraced(function* (threadId: Parameters<Threads["Service"]["get"]>[0]) {
  const items = yield* (yield* Threads).itemsAfter(threadId, 0);
  return items.flatMap(({ content }) => (content._tag === "User" ? [content.text] : []));
});

layer(
  LoftThatStops().pipe(
    Layer.tap((loft) =>
      Effect.provideContext(Effect.all([onServer(Effect.andThen(zone, thread())), restart({ plugins })]), loft),
    ),
  ),
  { excludeTestServices: true, timeout: "1 minute" },
)((it) => {
  it.effect("brings a group that got another ID before this version back to the thread that it had", () =>
    Effect.gen(function* () {
      const id = yield* onServer(
        Effect.gen(function* () {
          const { save } = yield* app.services;
          yield* save(yield* wantedBot((yield* zone).id));
          const [bot] = yield* Effect.flatMap(chats, ({ known }) => known).pipe(
            waitUntil("the bot among chats", (all) => all.length > 0),
          );
          return bot?.id ?? ConnectionId.make("telegram:none");
        }),
      );
      const tiedAt = (chat: { readonly id: number }) =>
        Effect.flatMap(chatStore, ({ ties }) => ties.at(id, placeOf(chat))).pipe(Effect.orDie);
      /** The bot is there, the person has said whom it listens to, and somebody has asked it something. */
      const talksIn = Effect.fnUntraced(function* (chat: { readonly id: number }, words: string) {
        const { groups } = yield* chats;
        yield* telegram.happens(joinedOf(chat));
        yield* groups
          .unanswered(id)
          .pipe(waitUntil("the person to be asked", (all) => all.some(({ place }) => place === placeOf(chat))));
        yield* groups.listen(id, placeOf(chat), "everybody");
        yield* telegram.happens(inGroup(11, words, chat));
        const { threadId } = yield* tiedAt(chat).pipe(waitForSome(`the thread of ${words}`));
        yield* tiedAt(chat).pipe(waitUntil("an answer", (tie) => tie?.awaited === null && tie.owes === null));
        return threadId;
      });
      const both = yield* onServer(
        Effect.gen(function* () {
          yield* telegram.happens(messageOf(1, (yield* (yield* chats).link(id)).code));
          yield* Effect.flatMap(chatStore, ({ owners }) => owners.of(id)).pipe(waitForSome("the owner"));
          const older = yield* talksIn(CREW, "remember the milk");
          yield* (yield* chatStore).rules.set(id, {
            about: { _tag: "Place", place: placeOf(CREW) },
            says: { may: "read", listensTo: "everybody" },
          });
          // As Loft took it until now: it had left the one group, and was in another one.
          yield* telegram.happens(joinedOf(CREW, "left"));
          const newer = yield* talksIn(CREW_NOW, "what was it?");
          return { older, newer };
        }).pipe(Effect.orDie),
      );
      telegram.now.moved.set(CREW.id, CREW_NOW.id);
      yield* restart({ plugins });
      yield* onServer(
        Effect.gen(function* () {
          const isHealed = tiedAt(CREW_NOW).pipe(Effect.map((tie) => tie?.threadId === both.older));
          yield* isHealed.pipe(waitUntil("the older thread", (is) => is));
          yield* telegram.happens(inGroup(12, "and bread?", CREW_NOW));
          yield* heardIn(both.older).pipe(
            waitUntil("the message", (all) => all.some((text) => text.includes("and bread?"))),
          );
          const store = yield* chatStore;
          const rules = yield* store.rules.of(id);
          const places = (yield* store.ties.ofThread(both.newer)).map(({ place }) => place);
          const known = (yield* store.rules.known(id)).flatMap(({ about }) =>
            about._tag === "Place" ? about.place : [],
          );
          expect(both.newer).not.toBe(both.older);
          expect(rules).toEqual([
            { about: { _tag: "Place", place: placeOf(CREW_NOW) }, says: { may: "read", listensTo: "everybody" } },
          ]);
          expect(yield* tiedAt(CREW)).toBeUndefined();
          expect(places).toEqual([`${placeOf(CREW_NOW)}/r11`]);
          expect(known).toEqual([placeOf(CREW_NOW)]);
          expect((yield* heardIn(both.newer)).filter((text) => text.includes("bread"))).toEqual([]);
        }).pipe(Effect.orDie),
      );
    }),
  );
});
