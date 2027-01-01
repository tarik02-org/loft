// @module-tag database
import { ask as askStore } from "@loft/database/Store";
import { waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import type { ThreadId } from "@loft/domain/Thread";
import type { Rule } from "@loft/plugin-chat/rules";
import { codingPlugin } from "@loft/plugin-coding/server/plugin";
import {
  aPull,
  fakeForgePlugin,
  FORGE_ADDRESS,
  merged,
  pulls,
  resetForge,
} from "@loft/plugin-coding/testing/fakeForge";
import { afterEach, expect, layer } from "@effect/vitest";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { Requests } from "../src/access/Requests.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { Threads } from "../src/threads/Threads.ts";
import { forFile } from "./support/forFile.ts";
import { hastenedTo } from "./support/hastened.ts";
import { ANNA, chats, chatStore, isWaitedForAt, makeQuay, ME, QUAY, WITH_CHAT } from "./support/kits/chatKit.ts";
import { account, codingApp, lookingAnew } from "./support/kits/forgeKit.ts";
import { BOIL, kettlePlugin } from "./support/kits/kettle.ts";
import { say, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call } from "./support/plain.ts";
import { saveZone } from "./support/saidSettings.ts";
import { linkTo } from "./support/threads.ts";

// What a thread asks that another one has started goes to where the person spoke: to the chat of that one, and to itself.
// Whose word such a thread works under is for Loft to say, so all of it runs here. The rest is in `plugins/chat/test`.

const quay = await forFile(makeQuay());
const plugins = [...WITH_CHAT, kettlePlugin, quay.plugin, codingPlugin, fakeForgePlugin, codingApp.plugin];
// How often links are looked at.
const clock = hastenedTo(0.03, "10 seconds");
afterEach(resetForge);
const direct = await forFile(quay.direct(ME));
const link = Effect.gen(function* () {
  yield* quay.isHeard.pipe(waitUntil("the chat to be heard", (is) => is));
  const { code } = yield* (yield* chats).link(QUAY);
  yield* quay.says(direct, code);
});
const rule = (says: Rule["says"], about: Rule["about"] = { _tag: "Everywhere" }) =>
  Effect.flatMap(chatStore, ({ rules }) => rules.set(QUAY, { about, says }));

/** Somebody has the agent do something, in a thread of its own. Answers with the place of that. */
const wants = Effect.fnUntraced(function* (text: string, { by = ME, channel = "Pier" } = {}) {
  const at = yield* quay.channelNamed(channel);
  const event = yield* quay.says(at, text, { by, mentionsSelf: true });
  return ChatThread.make("quay", `${at.id}/${event._tag === "MessageCreated" ? event.message.id : ""}`);
});
const named = (title: string) =>
  Effect.flatMap(ThreadStore, ({ list }) => askStore(list)).pipe(
    Effect.map((all) => all.find((one) => one.title === title && one.startedBy !== null)),
  );
/** The one that an agent has started, for which the person may have to give leave first. */
const started = Effect.fnUntraced(function* (title: string) {
  const requests = yield* Requests;
  return yield* Effect.gen(function* () {
    const found = yield* named(title);
    if (found === undefined) {
      yield* Effect.forEach(yield* requests.open, ({ id, ask }) =>
        ask._tag === "Approval" && ask.action.kind.endsWith(".start")
          ? Effect.ignore(requests.answer(id, { _tag: "Approved" }))
          : Effect.void,
      );
    }
    return found;
  }).pipe(waitForSome(`the thread ${title}`));
});
/** What a thread waits for the person with, other than what it did before. */
const openIn = Effect.fnUntraced(function* (id: ThreadId, before?: string) {
  const requests = yield* Requests;
  return yield* requests.open.pipe(
    Effect.map((all) => all.find((one) => one.threadId === id && one.id !== before)),
    waitForSome(`a question of thread ${id}`),
  );
});
const postedFor = Effect.fnUntraced(function* (requestId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [posted] = yield* sql`
    SELECT message_id, place FROM plugin_chat.asks WHERE request_id = ${requestId} AND message_id IS NOT NULL
  `;
  return posted === undefined ? undefined : { id: String(posted["message_id"]), place: String(posted["place"]) };
});
/** The message that asks for it, once it is there. */
const askedFor = Effect.fnUntraced(function* (requestId: string, place = direct) {
  const { id, place: at } = yield* postedFor(requestId).pipe(waitForSome("the message with the question"));
  const text = (yield* quay.read(place)).find((one) => one.id === id)?.text ?? "";
  return { id, place: at, text };
});
const allow = (id: Parameters<Requests["Service"]["answer"]>[0]) =>
  Effect.flatMap(Requests, ({ answer }) => answer(id, { _tag: "Approved" }));
const rested = (id: ThreadId) =>
  Effect.flatMap(Threads, ({ get }) => get(id)).pipe(
    waitUntil("the agent to rest", ({ state }) => state !== "running"),
  );
const asksOf = (id: ThreadId) => Effect.flatMap(chats, (all) => all.asksOf(id));

layer(
  LoftThatStops().pipe(
    Layer.tap((loft) =>
      Effect.provideContext(Effect.all([onServer(Effect.andThen(zone, thread())), restart({ plugins, clock })]), loft),
    ),
  ),
  { excludeTestServices: true, timeout: "1 minute" },
)((it) => {
  it.effect.each([
    { title: "Lamp", how: call("start_thread", { title: "Lamp", task: BOIL, wait: false }) },
    { title: "Lighthouse", how: call("start_project", { name: "Lighthouse", task: BOIL }) },
  ])("asks in the chat of the thread that has started $title, also after a restart", ({ title, how }) =>
    Effect.gen(function* () {
      const { id, requestId } = yield* onServer(
        Effect.gen(function* () {
          yield* link;
          yield* rule({ approvals: "loft" });
          yield* wants(how);
          const own = yield* started(title);
          const { id: open } = yield* openIn(own.id);
          yield* rested(own.startedBy?.threadId ?? own.id);
          yield* rule({});
          return { id: own.id, requestId: open };
        }),
      );
      yield* restart({ plugins, clock });
      const seen = yield* onServer(
        Effect.gen(function* () {
          const requests = yield* Requests;
          const asked = yield* askedFor(requestId);
          const root = (yield* (yield* Threads).get(id)).startedBy?.threadId;
          const shown = yield* asksOf(id);
          yield* quay.press(asked.id, "chat-answer-0", ANNA);
          const afterAnna = (yield* requests.open).map((one) => one.threadId);
          yield* quay.press(asked.id, "chat-answer-0", ME);
          yield* rested(id);
          const end = yield* Effect.map(quay.read(direct), (all) => all.find((one) => one.id === asked.id)?.text).pipe(
            waitUntil("the message to say so", (text) => text?.includes("Allowed.") === true),
          );
          return { asked, root, shown, afterAnna, end, left: (yield* requests.open).length };
        }),
      );
      expect(seen.asked.text).toContain(`\`${title}\``);
      expect(seen.shown).toEqual({ connectionId: QUAY, place: null, from: seen.root });
      expect(seen).toMatchObject({ afterAnna: [id], left: 0 });
    }),
  );

  it.effect(
    "asks only in the thread once the person writes to it in the app, until it has work from the chat again",
    () =>
      onServer(
        Effect.gen(function* () {
          yield* link;
          const place = yield* wants(call("start_thread", { title: "Buoy", task: BOIL }));
          const own = yield* started("Buoy");
          const first = yield* openIn(own.id);
          yield* askedFor(first.id);
          // Its agent works on, and has this in the same turn.
          yield* start(own.id, BOIL);
          const taken = yield* asksOf(own.id);
          yield* allow(first.id);
          const second = yield* openIn(own.id, first.id);
          yield* quay.says(place, call("tell_thread", { thread: linkTo(own.id), message: BOIL }));
          yield* allow(second.id);
          const third = yield* openIn(own.id, second.id);
          const { text } = yield* askedFor(third.id);
          const seen = { taken, second: yield* postedFor(second.id), isNamed: text.includes("`Buoy`") };
          yield* allow(third.id);
          expect(seen).toEqual({ taken: null, second: undefined, isNamed: true });
        }),
      ),
  );

  it.effect("asks in the chat for what a started thread does once the checks that it waited for are green", () =>
    onServer(
      Effect.gen(function* () {
        yield* link;
        const pull = `${FORGE_ADDRESS}/acme/app/pull/7`;
        const check = { id: "1", name: "test", description: null, url: null, took: null, hasLog: true };
        pulls.set(7, aPull(7, { checks: [{ ...check, state: "pending" }] }));
        // The one that the chat is in.
        const [{ id: zoneId, name } = yield* zone] = yield* (yield* Catalog).zones;
        yield* saveZone(zoneId, { name, settings: { equipment: { "*": "on" } } });
        yield* account(zoneId);
        const task = call("pulls__watch", { pull, note: call("pulls__merge", { pull }) });
        yield* wants(call("start_thread", { title: "Slipway", task, wait: false }));
        const own = yield* started("Slipway");
        const { links } = yield* codingApp.services;
        yield* links
          .ofThread(own.id)
          .pipe(waitUntil("the pull request to be watched", (all) => all.some(({ isWatched }) => isWatched)));
        yield* rested(own.id);
        pulls.set(7, aPull(7, { checks: [{ ...check, state: "success" }] }));
        const { id } = yield* openIn(own.id).pipe(lookingAnew(own.id));
        const asked = yield* askedFor(id);
        const shown = yield* asksOf(own.id);
        // It is answered in the app, and the chat says so.
        yield* allow(id);
        const end = yield* Effect.map(quay.read(direct), (all) => all.find((one) => one.id === asked.id)?.text).pipe(
          waitUntil("the message to say so", (text) => text?.includes("Allowed.") === true),
        );
        yield* rested(own.id);
        const seen = { shown, text: asked.text, end, merged: merged.map(({ number }) => number) };
        expect(seen.text).toContain("`Slipway`");
        expect(seen.shown).toEqual({ connectionId: QUAY, place: null, from: own.startedBy?.threadId });
        expect(seen.merged).toEqual([7]);
      }),
    ),
  );

  it.effect("asks in the chat that a started thread has itself, once the person writes there", () =>
    onServer(
      Effect.gen(function* () {
        yield* link;
        yield* rule({ approvals: "there" });
        const root = yield* wants(call("start_thread", { title: "Crane", task: BOIL }));
        const own = yield* started("Crane");
        const first = yield* openIn(own.id);
        const before = yield* askedFor(first.id, root);
        yield* rule({ approvals: "there", goesTo: { _tag: "Thread", threadId: own.id } });
        const place = yield* wants(BOIL, { channel: "Yard" });
        yield* Effect.flatMap(chatStore, ({ ties }) => ties.at(QUAY, ChatThread.toString(place))).pipe(
          waitForSome("the thread of the place"),
        );
        // Somebody writes where the work came from once more, which is about that.
        const thanks = yield* quay.says(root, "Thank you");
        const thanksId = thanks._tag === "MessageCreated" ? thanks.message.id : "";
        yield* Effect.flatMap(chatStore, ({ ties }) => ties.at(QUAY, ChatThread.toString(root))).pipe(
          waitUntil("that message to be the last one there", (tie) => tie?.lastId === thanksId),
        );
        yield* allow(first.id);
        const second = yield* openIn(own.id, first.id);
        const after = yield* askedFor(second.id, place);
        const shown = yield* asksOf(own.id);
        yield* allow(second.id);
        yield* rule({});
        const seen = { before: before.place, after: after.place, shown };
        expect(seen).toEqual({
          before: ChatThread.toString(root),
          after: ChatThread.toString(place),
          shown: { connectionId: QUAY, place: "#Yard", from: null },
        });
      }),
    ),
  );

  it.effect("lets the person decline in a chat what is too long for it, and allow it only in Loft", () =>
    onServer(
      Effect.gen(function* () {
        yield* link;
        yield* wants(call("start_thread", { title: "Rigging", task: call("boil", { for: "Tea ".repeat(2000) }) }));
        const own = yield* started("Rigging");
        const { id } = yield* openIn(own.id);
        const asked = yield* askedFor(id);
        const canAllow = yield* quay.press(asked.id, "chat-answer-0").pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
        const isOpen = (yield* (yield* Requests).open).some((one) => one.id === id);
        yield* quay.press(asked.id, "chat-answer-1");
        yield* rested(own.id);
        const { answer } = yield* (yield* Requests).get(id);
        const seen = { canAllow, isOpen, answer: answer?._tag, isSaid: asked.text.includes("only allow it in Loft") };
        expect(seen).toEqual({ canAllow: false, isOpen: true, answer: "Declined", isSaid: true });
      }),
    ),
  );

  it.effect("tells a chat nothing of a thread that work in the app has started", () =>
    onServer(
      Effect.gen(function* () {
        yield* link;
        const place = yield* wants("= From the chat");
        const { ties } = yield* chatStore;
        const { threadId } = yield* ties.at(QUAY, ChatThread.toString(place)).pipe(waitForSome("its thread"));
        // It says nothing there, so the chat reminds it once, and that is work from the chat too.
        yield* isWaitedForAt(place).pipe(waitUntil("the chat to be done with it", (is) => !is));
        yield* say(threadId, call("start_thread", { title: "Rope", task: BOIL, wait: false }));
        const own = yield* started("Rope");
        const { id } = yield* openIn(own.id);
        const seen = { ofRoot: yield* asksOf(threadId), ofStarted: yield* asksOf(own.id) };
        yield* allow(id);
        expect(seen).toEqual({ ofRoot: null, ofStarted: null });
      }),
    ),
  );
});
