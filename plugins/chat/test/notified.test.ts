import type { Ask } from "@loft/domain/Request";
import { ThreadId } from "@loft/domain/Thread";
import type { NotificationChannel, ToNotify } from "@loft/plugin/server/NotificationChannels";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeQuay, QUAY } from "../src/testing/quay.ts";
import { asTimePasses, ELSEWHERE as FAR, makeChatHost, reply } from "./chatHost.ts";
import { begin, belowLast, linked, said, saidIn, textsIn } from "./chatSteps.ts";

// Notifications of Loft in the chat that the person has with the bot alone.

const LOOKS: Ask = { _tag: "Visit", from: "tests", message: "Sign in", url: "https://example.com/" };
const about = (threadId: ThreadId, more: Partial<ToNotify> = {}): ToNotify => ({
  threadId,
  kind: "done",
  title: "The cellar",
  body: "Is done",
  url: `https://loft.example/threads/${threadId}`,
  isQuiet: false,
  before: undefined,
  ...more,
});
/** The bot looks for a place for answers below it, which takes a moment. */
const tell = (channel: NotificationChannel, one: ToNotify) => asTimePasses("the person to be told", channel.tell(one));
const ELSEWHERE = ThreadId.make("00000000-0000-4000-8000-000000000001");

describe("notifications in a chat", () => {
  it.effect(
    "wait until the person has linked their account, and then come to their direct chat with a way to Loft",
    () =>
      Effect.gen(function* () {
        const quay = yield* makeQuay();
        const chat = yield* makeChatHost({ quay });
        const channel = yield* chat.channel;
        expect(channel).toMatchObject({ name: QUAY, of: "quay", title: "Quay · harbour" });
        expect(yield* channel.isReady).toBe(false);
        expect(yield* Effect.flip(channel.tell(about(ELSEWHERE)))).toMatchObject({ isFinal: true });
        const direct = yield* chat.link(quay);
        expect(yield* channel.isReady).toBe(true);
        yield* channel.tell(about(ELSEWHERE, { title: "Ask *@Anna*" }));
        // A title is somebody's words, and is no formatting of Loft's.
        expect((yield* textsIn(quay, direct)).at(-1)).toBe("`Ask *@Anna*`\nIs done");
      }),
  );

  it.effect("are one for each thread, always a new message, and gone once they are over", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      const channel = yield* chat.channel;
      const none = (yield* saidIn(quay, direct)).length;
      const first = yield* channel.tell(about(ELSEWHERE, { kind: "failed", body: "Failed" }));
      const [one] = (yield* saidIn(quay, direct)).slice(none);
      const second = yield* channel.tell(about(ELSEWHERE, { before: first }));
      const [other, ...more] = (yield* saidIn(quay, direct)).slice(none);
      expect(more).toEqual([]);
      expect(other?.text).toContain("Is done");
      expect(other?.id).not.toBe(one?.id);
      yield* channel.takeBack(second ?? "");
      expect(yield* saidIn(quay, direct)).toHaveLength(none);
    }),
  );

  it.effect("say nothing that the direct chat says already: what is asked there, and what the bot answers there", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      const channel = yield* chat.channel;
      const pier = yield* begin(chat, quay, "Pier", "Open the shop");
      yield* chat.asks(pier.threadId, LOOKS);
      yield* said(chat, quay, direct, 1);
      expect(
        yield* tell(channel, about(pier.threadId, { kind: "asks", body: "Asks you to open a page" })),
      ).toBeUndefined();
      // That it is done is said at the pier, which is not where the person hears of it.
      expect(yield* tell(channel, about(pier.threadId))).toEqual(expect.any(String));

      yield* quay.says(direct, "When is it high?");
      const own = yield* chat.heardBy("When is it high?");
      yield* chat.answers(own, reply("direct", "At noon"));
      expect(yield* tell(channel, about(own))).toBeUndefined();
      expect(yield* tell(channel, about(own, { kind: "failed", body: "Failed" }))).toEqual(expect.any(String));
    }),
  );

  it.effect("bring an answer to the thread that they are about, and only within its zone", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      const channel = yield* chat.channel;
      const cellar = yield* chat.threadIn(yield* chat.project("Shop"), "The cellar");
      yield* tell(channel, about(cellar));
      yield* quay.says(yield* belowLast(chat, quay, direct), "Lock it");
      const heard = yield* chat.heardBy("Lock it");
      yield* chat.ends(heard);
      const far = yield* chat.threadIn(yield* chat.project("Far", { zoneId: FAR }), "The attic");
      yield* tell(channel, about(far));
      const last = (yield* saidIn(quay, direct)).at(-1);
      yield* quay.says(yield* quay.startThread(direct, last?.id ?? ""), "Lock that too");
      expect(heard).toBe(cellar);
      expect(yield* chat.heardBy("Lock that too")).not.toBe(far);
    }),
  );

  it.effect("say what a thread asks in Loft alone, and are tried again while the service is away", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      const channel = yield* chat.channel;
      const project = yield* chat.project("Shop");
      const inLoft = yield* chat.threadIn(project);
      yield* chat.asks(inLoft, LOOKS);
      expect(yield* tell(channel, about(inLoft, { kind: "asks" }))).toEqual(expect.any(String));
      yield* quay.away(true);
      expect(yield* Effect.flip(channel.tell(about(ELSEWHERE)))).toMatchObject({ isFinal: false });
    }),
  );
});
