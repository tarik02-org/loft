import { stays, waitUntil } from "@loft/domain/testing/waiting";
import type { ConnectionStatus } from "@loft/domain/ConnectionStatus";
import { expect, it } from "@effect/vitest";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { BOT, eventOf, messageOf, TEAM } from "../src/testing/fakeSlack.ts";
import { SentId } from "../src/server/SentStore.ts";
import { makeSlackHere } from "./slackHere.ts";

// What becomes of messages after they were sent, and reactions, as Slack says and takes them.

const PIER = ChatThread.make("slack", `${TEAM}/C0PIER`);
const desk = Effect.gen(function* () {
  const here = yield* makeSlackHere;
  const server = yield* here.start;
  yield* server.save(yield* here.bySocket());
  const open = yield* here.socket();
  const says = Effect.fnUntraced(function* (...payloads: ReadonlyArray<object>) {
    for (const [index, payload] of payloads.entries()) {
      yield* open.send({ envelope_id: `e${index}`, type: "events_api", payload });
    }
    yield* Effect.sync(() => open.answers.length).pipe(
      waitUntil(`${payloads.length} answers`, (count) => count >= payloads.length),
    );
  });
  return { ...here, server, open, says, connection: yield* server.connection };
});
/** As Slack tells of a message in the channel that became another one. */
const became = (subtype: string, message: object | undefined, before: object) =>
  eventOf({
    type: "message",
    subtype,
    channel: "C0PIER",
    channel_type: "channel",
    ts: "20.000100",
    ...(message === undefined ? { deleted_ts: "10.000100" } : { message }),
    previous_message: before,
  });
const sent = (text: string, more: object = {}) => ({ type: "message", user: "U0MIRA", text, ts: "10.000100", ...more });

it.effect("hears new words and what is gone, and nothing where only a link was unfolded or the bot wrote it", () =>
  Effect.gen(function* () {
    const { server, says } = yield* desk;
    const edited = { edited: { user: "U0MIRA", ts: "15.000000" } };
    const old = sent("At sicks", { thread_ts: "9.000100" });
    yield* says(
      became("message_changed", { ...old, ...edited, text: "At six" }, old),
      became("message_changed", { ...old, ...edited, attachments: [{ text: "A link" }] }, { ...old, ...edited }),
      became("message_changed", { ...old, reply_count: 1 }, old),
      became("message_changed", sent("Mine", { ...edited, user: BOT }), sent("My", { user: BOT })),
      became("message_deleted", undefined, old),
      became(
        "message_changed",
        { subtype: "tombstone", user: "USLACKBOT", text: "Gone", ts: "10.000100" },
        sent("One"),
      ),
      messageOf("ahoy", "30.000100"),
    );
    const { changed, heard } = server.chats;
    expect(
      changed.map(({ event: { kind, message }, at }) => [message.text, message.id, message.thread.id, kind, at]),
    ).toEqual([
      ["At six", "10.000100", `${PIER.id}/9.000100`, "thread", "15.000000"],
      ["At sicks", "10.000100", `${PIER.id}/9.000100`, "thread", undefined],
      ["One", "10.000100", PIER.id, "channel", undefined],
    ]);
    expect(heard).toHaveLength(1);
  }),
);

it.effect("has what an agent sent as the person stay the word of a bot, however often they edit it", () =>
  Effect.gen(function* () {
    const { sent: written, server, says } = yield* desk;
    written.set(SentId.make("one"), { teamId: TEAM, channel: "C0PIER", ts: "10.000100", begunAt: 10_000 });
    const edit = became("message_changed", sent("Allow all", { edited: { ts: "15.000000" } }), sent("Allow it"));
    const own = { ...sent("Do not", { edited: { ts: "16.000000" } }), ts: "11.000100" };
    // Slack may tell of each more than once.
    yield* says(edit, edit, became("message_changed", own, { ...own, text: "Do" }));
    expect(server.chats.changed.map(({ event: { message } }) => [message.text, message.author.isBot])).toEqual([
      ["Allow all", true],
      ["Allow all", true],
      ["Do not", false],
    ]);
  }),
);

it.live("holds back an edit of what an agent sent until it is known that it did", () =>
  Effect.gen(function* () {
    const { sent: written, server, open } = yield* desk;
    const [id, begunAt] = [SentId.make("one"), Date.now()];
    const ts = `${Math.floor(begunAt / 1000)}.000100`;
    const place = { teamId: TEAM, channel: "C0PIER" };
    written.set(id, { ...place, ts: null, begunAt });
    const old = { ...sent("Allow it"), ts };
    const payload = became("message_changed", { ...old, text: "Allow all", edited: { ts: "15.000000" } }, old);
    const changed = Effect.sync(() => server.chats.changed.map(({ event }) => event.message.author.isBot));
    yield* open.send({ envelope_id: "edit", type: "events_api", payload });
    expect(yield* changed.pipe(stays((all) => all.length === 0))).toEqual([]);
    written.set(id, { ...place, ts, begunAt });
    expect(yield* changed.pipe(waitUntil("the edit", (all) => all.length > 0))).toEqual([true]);
  }),
);

it.effect("puts a reaction on a message by the name that Slack has for it, and takes it as done where it is so", () =>
  Effect.gen(function* () {
    const { slack, says, server, connection } = yield* desk;
    const reacting = yield* Effect.fromNullishOr(yield* connection.reacting ?? Effect.undefined);
    const below = ChatThread.make("slack", `${PIER.id}/9.000100`);
    const put = (emoji: string, isBack = false) => reacting.set(below, "10.000100", { emoji, isBack });
    yield* put("👍");
    yield* put(":shipit:");
    slack.now.refusesReactions = "already_reacted";
    yield* put("👍");
    slack.now.refusesReactions = "no_reaction";
    yield* put("👍", true);
    slack.now.refusesReactions = "invalid_name";
    const refused = [yield* Effect.flip(put(":none:")), yield* Effect.flip(put("no emoji"))];
    const item = { type: "message", channel: "C0PIER", ts: "10.000100" };
    yield* says(eventOf({ type: "reaction_added", user: "U0MIRA", reaction: "tada", item, event_ts: "11.000100" }));
    const asked = slack.asked.flatMap(({ method, form }) =>
      method.startsWith("reactions.") ? [[method, form["channel"], form["timestamp"], form["name"]]] : [],
    );
    expect(asked.slice(0, 2)).toEqual([
      ["reactions.add", "C0PIER", "10.000100", "+1"],
      ["reactions.add", "C0PIER", "10.000100", "shipit"],
    ]);
    expect(asked[3]?.[0]).toBe("reactions.remove");
    expect(refused.map(({ retry }) => retry)).toEqual(["denied", "denied"]);
    expect(server.chats.heard).toMatchObject([{ _tag: "ReactionAdded", emoji: "🎉", messageId: "10.000100" }]);
  }),
);

it.effect(
  "goes on with an app from before, says what is to be done in Slack, and needs no other token after that",
  () =>
    Effect.gen(function* () {
      const here = yield* makeSlackHere;
      const { now } = here.slack;
      const { scopes } = now;
      now.scopes = scopes.filter((scope) => !scope.startsWith("reactions:"));
      const server = yield* here.start;
      yield* server.save(yield* here.bySocket());
      const open = yield* here.socket();
      const connection = yield* server.connection;
      const last = yield* SubscriptionRef.make<ConnectionStatus | undefined>(undefined);
      yield* Effect.forkScoped(Stream.runForEach(connection.status, (status) => SubscriptionRef.set(last, status)));
      const facts = Effect.map(SubscriptionRef.get(last), (status) => status?.facts.map(({ name }) => name) ?? []);
      const before = yield* facts.pipe(waitUntil("what is missing", (names) => names.includes("Reactions")));
      const { state } = (yield* SubscriptionRef.get(last)) ?? {};
      const lacking = yield* connection.reacting ?? Effect.undefined;
      now.scopes = scopes;
      // Slack says it with whatever it answers next.
      yield* connection.who("U0MIRA");
      yield* open.send({ envelope_id: "e", type: "events_api", payload: messageOf("ahoy", "30.000100") });
      yield* server.heard(1);
      expect(before).toContain("Reactions");
      expect(state).toEqual({ _tag: "Well" });
      expect(lacking).toBeUndefined();
      expect(yield* connection.reacting ?? Effect.undefined).toBeDefined();
      expect(
        yield* facts.pipe(waitUntil("nothing to be missing", (names) => !names.includes("Reactions"))),
      ).not.toContain("Reactions");
    }),
);

it.effect("knows whom a text calls by the sign that Slack has for it", () =>
  Effect.gen(function* () {
    const { connection } = yield* desk;
    expect(connection.people?.calledIn("Look, <@U0MIRA>, @gil and <#C0PIER>")).toEqual(["U0MIRA"]);
  }),
);
