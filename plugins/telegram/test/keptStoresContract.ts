import { credentialRefOf } from "@loft/domain/Credential";
import type { ZoneId } from "@loft/domain/Zone";
import { expect, layer } from "@effect/vitest";
import type { ChatMessage } from "effect/chat/ChatMessage";
import * as ChatThread from "effect/chat/ChatThread";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { BotId } from "../src/Bot.ts";
import { BotStore } from "../src/server/BotStore.ts";
import { GroupStore } from "../src/server/GroupStore.ts";
import { MessageStore } from "../src/server/MessageStore.ts";
import { beforeId, chainAt, chatAt } from "../src/server/places.ts";

/** What the tables stand beside, wherever that is. */
export class KeptGround extends Context.Service<
  KeptGround,
  {
    readonly zone: Effect.Effect<ZoneId>;
    /** By the clock that messages are forgotten by. */
    readonly now: Effect.Effect<number>;
  }
>()("telegram/test/KeptGround") {}

const newId = () => crypto.randomUUID();
const GROUP = "-1001234";
const CHAIN = chainAt(GROUP, "11");
const SELF = "7001";

const said = (
  id: string,
  text: string,
  {
    thread = chatAt(GROUP),
    by = "501",
    at = 0,
  }: Partial<Pick<ChatMessage, "thread">> & { by?: string; at?: number } = {},
): ChatMessage => ({
  id,
  thread,
  timestamp: DateTime.makeUnsafe(at),
  author: { id: by, isBot: by === SELF, isSelf: by === SELF },
  text,
  mentions: [],
  attachments: [],
  raw: { said: text },
});
const texts = (all: ReadonlyArray<ChatMessage>) => all.map(({ text }) => text);

/** What the stores of groups and messages promise, wherever they keep them. */
export const keptStoresContract = <E>(where: Layer.Layer<BotStore | GroupStore | MessageStore | KeptGround, E>) => {
  layer(where)("stores of what bots hear", (it) => {
    const newBot = Effect.fnUntraced(function* (keptDays: number | null = 90) {
      const id = BotId.make(newId());
      yield* (yield* BotStore).write({
        id,
        accountId: id,
        username: "loft_bot",
        name: "Loft",
        zoneId: yield* (yield* KeptGround).zone,
        token: credentialRefOf("bot"),
        keptDays,
        hearsMentions: true,
        version: null,
      });
      return { id, messages: (yield* MessageStore).of({ id, keptDays }) };
    });
    it.effect("has each message once, as it is now, and where it was said first", () =>
      Effect.gen(function* () {
        const { messages } = yield* newBot();
        const other = yield* newBot();
        yield* messages.keep(said("9", "At six"));
        yield* messages.keep(said("9", "At seven", { thread: CHAIN }));
        yield* messages.keep(said("10", "Mine", { by: SELF }));
        yield* messages.reword(chatAt(GROUP), "10", "Mine, and longer");
        const found = yield* messages.find(chatAt(GROUP), "9");
        const own = yield* messages.find(CHAIN, "10");
        const place = yield* messages.placeOfMessage(CHAIN, "9");
        yield* messages.beginsChain(chatAt(GROUP), "10", chainAt(GROUP, "10"));
        const begun = yield* messages.placeOfMessage(chatAt(GROUP), "10");
        yield* messages.forget(chatAt(GROUP), "9");
        expect(found?.text).toBe("At seven");
        expect(found).toMatchObject({ id: "9", author: { id: "501" }, raw: { said: found?.text } });
        expect(own).toMatchObject({ text: "Mine, and longer", author: { isSelf: true } });
        expect(place).toEqual(chatAt(GROUP));
        expect(begun?.id).toBe(chainAt(GROUP, "10").id);
        expect(yield* messages.find(chatAt(GROUP), "9")).toBeUndefined();
        expect(yield* messages.placeOfMessage(chatAt(GROUP), "9")).toBeUndefined();
        expect(yield* other.messages.find(chatAt(GROUP), "10")).toBeUndefined();
      }),
    );

    it.effect(
      "tells a chain with the message that it began with, and a chat without its chains, in either direction",
      () =>
        Effect.gen(function* () {
          const { messages } = yield* newBot();
          yield* messages.keep(said("100", "third", { thread: CHAIN }));
          yield* messages.keep(said("11", "first"));
          yield* messages.keep(said("12", "beside it"));
          yield* messages.keep(said("99", "second", { thread: CHAIN, by: SELF }));
          yield* messages.keep(said("13", "elsewhere", { thread: chatAt("501") }));
          const history = (...[thread, direction, from]: Parameters<typeof messages.history>) =>
            Effect.map(Stream.runCollect(messages.history(thread, direction, from)), texts);
          expect(yield* history(CHAIN, "forward")).toEqual(["first", "second", "third"]);
          expect(yield* history(CHAIN, "backward", "100")).toEqual(["second", "first"]);
          expect(yield* history(CHAIN, "forward", "11")).toEqual(["second", "third"]);
          expect(yield* history(chatAt(GROUP), "backward")).toEqual(["beside it", "first"]);
          yield* messages.keep(said("101", "in a topic", { thread: ChatThread.make("telegram", `${GROUP}/45`) }));
          const talk = yield* Stream.runCollect(messages.talk(chatAt(GROUP)));
          expect(texts(talk)).toEqual(["third", "second", "beside it", "first"]);
          expect(talk[0]?.thread).toEqual(CHAIN);
          expect(yield* messages.lastOfOthers(CHAIN, SELF)).toBe("100");
          expect(yield* messages.lastOfOthers(CHAIN, "501")).toBe("99");
          expect(yield* messages.lastOfOthers(chatAt("-100999"), SELF)).toBeUndefined();
        }),
    );

    it.effect("tells a long history to its end", () =>
      Effect.gen(function* () {
        const { messages } = yield* newBot();
        const ids = Array.from({ length: 101 }, (_, index) => String(index + 1));
        yield* Effect.forEach(ids, (id) => messages.keep(said(id, id)), { discard: true });
        const back = yield* Stream.runCollect(messages.history(chatAt(GROUP), "backward"));
        expect(texts(back)).toEqual(ids.toReversed());
      }),
    );

    it.effect("knows what somebody said last, and forgets what is older than the person wants it kept", () =>
      Effect.gen(function* () {
        const [some, all] = [yield* newBot(30), yield* newBot(null)];
        const now = yield* (yield* KeptGround).now;
        const days = (count: number) => now - Duration.toMillis(Duration.days(count));
        for (const { messages } of [some, all]) {
          yield* messages.keep(said("5", "last", { at: days(29), thread: chatAt("501") }));
          yield* messages.keep(said("6", "old", { at: days(31) }));
          yield* messages.forgetOld;
        }
        const left = Effect.forEach([some, all], ({ messages }) =>
          Effect.map(messages.find(chatAt(GROUP), "6"), (found) => found?.text),
        );
        expect(yield* left).toEqual([undefined, "old"]);
        expect((yield* all.messages.lastBy("501"))?.text).toBe("last");
        expect(yield* all.messages.lastBy("502")).toBeUndefined();
      }),
    );

    it.effect("has the groups of each bot, which are allowed one by one and anew once it comes back", () =>
      Effect.gen(function* () {
        const groups = yield* GroupStore;
        const [{ id, messages }, other] = [yield* newBot(), yield* newBot()];
        yield* groups.put(id, { chatId: GROUP, name: "Tides" });
        yield* groups.put(id, { chatId: "-100999", name: "Harbour" });
        yield* groups.allow(id, GROUP, true);
        yield* groups.put(id, { chatId: GROUP, name: "Ebb" });
        yield* messages.keep(said("1", "one"));
        yield* messages.keep(said("2", "two", { thread: CHAIN }));
        const listed = yield* groups.list(id);
        const shown = yield* groups.shown(id);
        yield* groups.forget(id, GROUP);
        const forgotten = (yield* groups.shown(id)).map(({ kept }) => kept);
        yield* groups.remove(id, GROUP);
        yield* groups.put(id, { chatId: GROUP, name: "Ebb" });
        expect(listed).toEqual([
          { chatId: GROUP, name: "Ebb", isKept: true },
          { chatId: "-100999", name: "Harbour", isKept: false },
        ]);
        expect(shown).toEqual([
          { chatId: GROUP, name: "Ebb", kept: 2 },
          { chatId: "-100999", name: "Harbour", kept: 0 },
        ]);
        expect(forgotten).toEqual([0, 0]);
        expect((yield* groups.list(id)).map(({ chatId, isKept }) => [chatId, isKept])).toEqual([
          ["-100999", false],
          [GROUP, false],
        ]);
        expect(yield* groups.list(other.id)).toEqual([]);
      }),
    );

    it.effect("keeps nothing of a bot that is gone", () =>
      Effect.gen(function* () {
        const { id, messages } = yield* newBot();
        yield* (yield* BotStore).remove(id);
        yield* messages.keep(said("1", "late", { at: yield* Clock.currentTimeMillis }));
        yield* (yield* GroupStore).put(id, { chatId: GROUP, name: "Tides" });
        expect(yield* messages.find(chatAt(GROUP), "1")).toBeUndefined();
        expect(yield* (yield* GroupStore).list(id)).toEqual([]);
      }),
    );

    it.effect("has all of a group by its new ID, before what is said there from then on", () =>
      Effect.gen(function* () {
        const groups = yield* GroupStore;
        const { id, messages } = yield* newBot();
        const [from, to] = ["-4321", "-1003000004321"];
        yield* groups.put(id, { chatId: from, name: "Crew" });
        yield* groups.allow(id, from, true);
        yield* messages.keep(said("11", "one", { thread: chatAt(from) }));
        yield* messages.keep({ ...said("12", "two", { thread: chainAt(from, "11") }), replyTo: { messageId: "11" } });
        yield* messages.keep(said("3", "three", { thread: chatAt(to) }));
        yield* messages.keep(said("9", "elsewhere"));
        // Telegram says it twice, by either ID.
        for (const _ of [from, to]) {
          yield* messages.move({ from, to });
          yield* groups.move(id, { from, to });
        }
        const all = yield* Stream.runCollect(messages.talk(chatAt(to)));
        const chain = chainAt(to, beforeId("11"));
        const below = yield* Stream.runCollect(messages.history(chain, "forward"));
        expect(texts(all)).toEqual(["three", "two", "one"]);
        expect(texts(below)).toEqual(["one", "two"]);
        expect(below[1]).toMatchObject({
          id: beforeId("12"),
          thread: chain,
          replyTo: { messageId: beforeId("11") },
          raw: { said: "two" },
        });
        expect(yield* messages.placeOfMessage(chatAt(to), beforeId("12"))).toEqual(chain);
        expect(yield* messages.lastOfOthers(chain, SELF)).toBe(beforeId("12"));
        expect(yield* messages.find(chatAt(to), "11")).toBeUndefined();
        expect((yield* messages.find(chatAt(GROUP), "9"))?.text).toBe("elsewhere");
        expect(yield* groups.list(id)).toEqual([{ chatId: to, name: "Crew", isKept: true }]);
      }),
    );

    it.effect("keeps what the person has allowed of a group that is there by both IDs", () =>
      Effect.gen(function* () {
        const groups = yield* GroupStore;
        const { id } = yield* newBot();
        const [from, to] = ["-4321", "-1003000004321"];
        yield* groups.put(id, { chatId: from, name: "Crew" });
        yield* groups.allow(id, from, true);
        yield* groups.put(id, { chatId: to, name: "Whole crew" });
        yield* groups.move(id, { from, to });
        expect(yield* groups.list(id)).toEqual([{ chatId: to, name: "Whole crew", isKept: true }]);
      }),
    );
  });
};
