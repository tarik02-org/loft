import { passing, stays, waitFor, waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import type { ChatEvent } from "effect/chat/ChatEvent";
import * as ChatThread from "effect/chat/ChatThread";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";

import { BOT_TOKEN, eventOf, messageOf, pressOf, TEAM } from "../src/testing/fakeSlack.ts";
import { SentId } from "../src/server/SentStore.ts";
import { makeSlackHere } from "./slackHere.ts";

// What is heard in a workspace, and what is said there. How one is added and lost is in `workspaces.test.ts`.

/** As Slack writes a time. */
const timeOf = (millis: number) => `${Math.floor(millis / 1000)}.000100`;
const at = (thread: string) => ChatThread.make("slack", `${TEAM}/${thread}`);
const texts = (events: ReadonlyArray<ChatEvent>) =>
  events.flatMap((event) => (event._tag === "MessageCreated" ? [event.message.text] : []));
const messagesOf = (events: ReadonlyArray<ChatEvent>) =>
  events.flatMap((event) => (event._tag === "MessageCreated" ? [event.message] : []));
const eventAs = (id: string, payload: object) => ({ envelope_id: id, type: "events_api", payload });

/** A server that has a workspace, over a socket that is open. */
const desk = Effect.gen(function* () {
  const here = yield* makeSlackHere;
  const server = yield* here.start;
  const wanted = yield* here.bySocket();
  const { id } = yield* server.save(wanted);
  const open = yield* here.socket();
  const answered = (count: number) =>
    Effect.sync(() => open.answers.map(({ envelope_id: one }) => one)).pipe(
      waitUntil(`${count} answers`, (all) => all.length >= count),
    );
  /** Slack says these one after the other, and the messages among them are heard. */
  const says = Effect.fnUntraced(function* (...payloads: ReadonlyArray<object>) {
    for (const [index, payload] of payloads.entries()) {
      yield* open.send(eventAs(`e${index}`, payload));
    }
    yield* answered(payloads.length);
    return server.chats.heard;
  });
  /** From now on by requests, to the address with this key. */
  const change = Effect.gen(function* () {
    yield* server.save({ ...here.byWebhook(wanted.botToken), id });
    yield* Effect.sync(() => open.isOpen).pipe(waitUntil("the socket to be closed", (is) => !is));
    yield* server.connection;
    return (yield* server.list)[0]?.hookKey ?? "";
  });
  return { ...here, server, open, answered, says, change, connection: yield* server.connection };
});

it.effect("hears the same over the socket and by requests, and one after the other", () =>
  Effect.gen(function* () {
    const { server, open, answered, change } = yield* desk;
    const { heard, pressed } = server.chats;
    const channel = { channel: "C0TIDE", channel_type: "channel", thread_ts: "9.000100" };
    const said = [
      messageOf("ahoy", "11.000100"),
      messageOf("and more", "12.000100"),
      messageOf("in a thread", "13.000100", channel),
    ];
    for (const [index, payload] of said.entries()) {
      yield* open.send({ ...eventAs(`e${index}`, payload), accepts_response_payload: false });
    }
    yield* open.send({ envelope_id: "p", type: "interactive", payload: pressOf("allow", "once") });
    const answers = (yield* answered(4)).toSorted();
    const overSocket = { heard: heard.splice(0), pressed: pressed.splice(0) };

    const key = yield* change;
    // Slack sends again what comes before anybody listens.
    yield* server.sent(key, said[0] ?? {}).pipe(waitUntil("it to be taken", (answer) => answer?._tag === "Said"));
    const form = new URLSearchParams({ payload: JSON.stringify(pressOf("allow", "once")) }).toString();
    const statuses = yield* Effect.forEach([said[1] ?? {}, said[2] ?? {}, form], (body) => server.sent(key, body));

    expect(texts(overSocket.heard)).toEqual(["ahoy", "and more", "in a thread"]);
    expect(overSocket.heard[2]).toMatchObject({ kind: "thread", thread: { id: `${TEAM}/C0TIDE/9.000100` } });
    expect(overSocket.pressed).toMatchObject([{ _tag: "ButtonClicked", id: "allow", value: "once", userId: "U0MIRA" }]);
    expect(answers).toEqual(["e0", "e1", "e2", "p"]);
    expect({ heard, pressed }).toEqual(overSocket);
    expect(statuses.map((answer) => answer?._tag)).toEqual(["Said", "Said", "Said"]);
  }),
);

it.effect("says that it has an event only once that is taken, whichever way it came", () =>
  Effect.gen(function* () {
    const { server, open, answered, change } = yield* desk;
    const { now } = server.chats;
    now.accepts = false;
    yield* open.send(eventAs("lost", messageOf("one", "11.000100")));
    // It is of the same connection, and taken after the first.
    yield* open.send({ envelope_id: "press", type: "interactive", payload: pressOf("allow", "once") });
    yield* answered(1);
    yield* Effect.sync(() => now.refused).pipe(waitUntil("the event to be refused", (count) => count > 0));
    now.accepts = true;
    yield* open.send(eventAs("again", messageOf("one", "11.000100")));
    const answers = yield* answered(2);

    const key = yield* change;
    const send = server.sent(key, messageOf("two", "12.000100"));
    yield* send.pipe(waitUntil("somebody to listen", (answer) => answer?._tag === "Said"));
    now.accepts = false;
    expect(answers).toEqual(["press", "again"]);
    expect(yield* send).toEqual({ _tag: "Later" });
  }),
);

it.effect("goes on with the next event where a connection ended before the last one was answered", () =>
  Effect.gen(function* () {
    const { server, open, slack, socket } = yield* desk;
    const [asked, goOn] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
    server.chats.now.first = Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(goOn));
    yield* open.send(eventAs("one", messageOf("before it ended", "11.000100")));
    yield* Deferred.await(asked).pipe(waitFor("the first event to be taken"));
    yield* open.close;
    const next = yield* Effect.sync(() => slack.sockets.length).pipe(
      passing("1 second"),
      waitUntil("another connection", (count) => count > 1),
      Effect.andThen(socket(1)),
    );
    yield* Deferred.succeed(goOn, undefined);
    yield* next.send(eventAs("two", messageOf("after that", "12.000100")));
    const answers = yield* Effect.sync(() => next.answers).pipe(waitUntil("an answer", (all) => all.length > 0));
    expect(texts(server.chats.heard)).toEqual(["before it ended", "after that"]);
    expect(answers.map(({ envelope_id: id }) => id)).toEqual(["two"]);
  }),
);

it.effect("takes one event after the other, and has no press wait for them", () =>
  Effect.gen(function* () {
    const { server, open, answered } = yield* desk;
    const [asked, goOn] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
    server.chats.now.first = Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(goOn));
    yield* open.send(eventAs("one", messageOf("first", "11.000100")));
    yield* Deferred.await(asked).pipe(waitFor("the first event to be taken"));
    server.chats.now.first = Effect.void;
    yield* open.send(eventAs("two", messageOf("second", "12.000100")));
    yield* open.send({ envelope_id: "press", type: "interactive", payload: pressOf("allow", "once") });
    // Slack waits for this one for three seconds only.
    const early = yield* answered(1);
    yield* Deferred.succeed(goOn, undefined);
    expect(early).toEqual(["press"]);
    expect(yield* answered(3)).toEqual(["press", "one", "two"]);
    expect(texts(server.chats.heard)).toEqual(["first", "second"]);
  }),
);

it.effect("drops what the bot says itself, and gives on what other bots say", () =>
  Effect.gen(function* () {
    const { says } = yield* desk;
    const { user: _user, ...theirs } = messageOf("theirs", "12.000100").event as { readonly user: string };
    const heard = yield* says(
      messageOf("mine", "11.000100", { user: "U0LOFT", bot_id: "B0LOFT" }),
      eventOf({ type: "member_joined_channel", user: "U0MIRA", channel: "C0TIDE" }),
      eventOf({ ...theirs, bot_id: "B0ELSE", subtype: "bot_message" }),
    );
    expect(texts(heard)).toEqual(["theirs"]);
    expect(heard[0]).toMatchObject({ message: { author: { id: "B0ELSE", isBot: true } } });
  }),
);

it.effect("says who somebody is by Slack's word, and where to open a place there", () =>
  Effect.gen(function* () {
    const { slack, connection } = yield* desk;
    const { who, linkTo, id } = connection;
    const kinds = yield* Effect.forEach(
      ["U0MIRA", "U0GUEST", "U0ROBIN", "U0GRID", "U0HERE", "U0APP", "B0ELSE"],
      (one) => Effect.map(who(one), ({ kind }) => kind),
    );
    const askedOf = () => slack.asked.filter(({ method }) => method === "users.info").length;
    const before = askedOf();
    const { known } = yield* who("U0MIRA");
    const nobody = yield* Effect.flip(who("U0GONE"));
    const mira = yield* Effect.fromNullishOr(slack.now.users.get("U0MIRA"));
    slack.now.users.set("U0GONE", { ...mira, id: "U0GONE" });
    const later = yield* who("U0GONE");
    expect(id).toBe(`slack:${TEAM}`);
    expect(kinds).toEqual(["member", "guest", "stranger", "stranger", "member", "bot", "bot"]);
    expect(known).toEqual({
      service: "slack",
      place: TEAM,
      placeName: "acme",
      id: "U0MIRA",
      handle: "mira",
      name: "Mira K",
      isBot: false,
    });
    // Mira was known already, and that somebody was not is not kept.
    expect(askedOf() - before).toBe(2);
    expect([nobody.reason._tag, later.kind]).toEqual(["NotFound", "member"]);
    expect([
      linkTo(at("C0TIDE")),
      linkTo(at("C0TIDE"), "9.000100"),
      linkTo(at("C0TIDE/9.000100")),
      linkTo(at("C0TIDE/9.000100"), "12.000200"),
    ]).toEqual([
      "https://acme.slack.com/archives/C0TIDE",
      "https://acme.slack.com/archives/C0TIDE/p9000100",
      "https://acme.slack.com/archives/C0TIDE/p9000100",
      "https://acme.slack.com/archives/C0TIDE/p12000200?thread_ts=9.000100&cid=C0TIDE",
    ]);
  }),
);

it.effect("knows whose a shared message is, and keeps it apart from what whoever shares it writes", () =>
  Effect.gen(function* () {
    const { says, connection } = yield* desk;
    const { forwarded, readable } = connection;
    const url = "https://acme.slack.com/archives/C0TIDE/p1789143307754349";
    const share = {
      is_share: true,
      is_msg_unfurl: true,
      text: "Ask <@U0GUEST>, or <@U0LOFT>",
      ts: "1789143307.754349",
      author_id: "U0GUEST",
      author_name: "Guest",
      channel_name: "tides",
      from_url: url,
      files: [{ id: "F0", name: "table.pdf", mimetype: "application/pdf", size: 9 }],
    };
    const { is_share: _is, ...unfolded } = share;
    const messages = messagesOf(
      yield* says(
        messageOf("<@U0LOFT> what do you *think*?", "20.000100", { attachments: [share] }),
        messageOf("", "21.000100", {
          attachments: [{ is_share: true, author_id: "U0NOWHERE", author_name: "Robin" }],
        }),
        messageOf(`See ${url}`, "22.000100", { attachments: [unfolded] }),
        messageOf("", "23.000100", { bot_id: "B0ELSE", subtype: "bot_message", attachments: [share] }),
      ),
    );
    const all = yield* Effect.forEach(messages, (message) => forwarded?.(message) ?? Effect.undefined);
    const first = yield* Effect.fromNullishOr(messages[0]);
    expect(all).toHaveLength(4);
    expect(all[0]).toMatchObject({
      text: "Ask @The U0GUEST, or @The U0LOFT",
      facts: {
        writer: { service: "slack", place: TEAM, id: "U0GUEST", name: "The U0GUEST" },
        from: { name: "#tides", url },
        at: 1_789_143_307_754,
        note: "what do you **think**?",
      },
      files: [{ id: "F0", name: "table.pdf" }],
    });
    expect(all[1]).toEqual({
      text: "(A shared message that Loft cannot read.)",
      facts: { writer: { service: "slack", place: TEAM, placeName: "acme", id: "U0NOWHERE", name: "Robin" } },
      files: [],
    });
    expect(all.slice(2)).toEqual([undefined, undefined]);
    // What a bot shares is none of its own words.
    const ofBot = yield* readable(yield* Effect.fromNullishOr(messages[3]));
    expect(ofBot).toContain("Ask @The U0GUEST");
    expect(ofBot.split("\n").every((line) => line.startsWith(">"))).toBe(true);
    expect(yield* readable(first)).toBe(
      "what do you **think**?\n\nForwarded from The U0GUEST:\n\n> Ask @The U0GUEST, or @The U0LOFT",
    );
  }),
);

it.effect("reads the content of an alert that an app has posted, and of one that a person shares", () =>
  Effect.gen(function* () {
    const { says, connection } = yield* desk;
    const blocks = [
      { type: "header", text: { type: "plain_text", text: "CPU above 90 %" } },
      { type: "section", text: { type: "mrkdwn", text: "*web-1* is at 97 %, ask <@U0GUEST>" } },
    ];
    const shared = {
      is_share: true,
      bot_id: "B0ELSE",
      author_name: "Alerts",
      footer: "Posted in #alerts",
      fallback: "[September 11th, 2026 9:15 AM] alerts: CPU above 90 %",
      message_blocks: [{ team: TEAM, channel: "C0TIDE", ts: "1789143307.754349", message: { blocks } }],
    };
    const [alert, forward] = messagesOf(
      yield* says(
        messageOf("CPU above 90 %", "30.000100", { bot_id: "B0ELSE", subtype: "bot_message", blocks }),
        messageOf("<@U0LOFT> look into this", "31.000100", { attachments: [shared] }),
      ),
    );
    const content = "## CPU above 90 %\n\n**web-1** is at 97 %, ask @The U0GUEST";
    expect(yield* connection.readable(yield* Effect.fromNullishOr(alert))).toBe(content);
    expect(yield* connection.forwarded?.(yield* Effect.fromNullishOr(forward)) ?? Effect.undefined).toMatchObject({
      text: content,
      facts: { note: "look into this" },
    });
  }),
);

it.effect(
  "says who alone sees a direct chat, also in a thread of it, and gives what is said as an agent reads it",
  () =>
    Effect.gen(function* () {
      const { slack, says, connection } = yield* desk;
      const text = "<@U0LOFT> ask <@U0GUEST> &amp; see <https://tides.example|the *page*>";
      const [message] = messagesOf(yield* says(messageOf(text, "11.000100")));
      // `G0CREW` is a direct chat of several.
      const alone = yield* Effect.forEach(["D0MIRA", "D0MIRA/9.000100", "C0TIDE", "G0CREW"], (place) =>
        connection.aloneWith(at(place)),
      );
      expect(alone).toEqual(["U0MIRA", "U0MIRA", null, null]);
      expect(slack.asked.filter(({ method }) => method === "conversations.info")).toHaveLength(1);
      expect(yield* connection.readable(yield* Effect.fromNullishOr(message))).toBe(
        "ask @The U0GUEST & see [the **page**](https://tides.example)",
      );
    }),
);

it.effect("resolves empty-label channel mentions via cached conversations.info and falls back when lookup fails", () =>
  Effect.gen(function* () {
    const { slack, says, connection } = yield* desk;
    const [first, second, third] = messagesOf(
      yield* says(
        messageOf("See <#C0TIDE|>, <#C0OTHER|kept> and <#C0GONE|>", "21.000100"),
        messageOf("Again <#C0TIDE|> and <#C0GONE|>", "22.000100"),
        messageOf("Now <#C0GONE|>", "23.000100"),
      ),
    );
    const askedChannels = () =>
      slack.asked
        .filter(({ method }) => method === "conversations.info")
        .map(({ form }) => form["channel"] ?? "")
        .toSorted((left, right) => left.localeCompare(right));
    expect(yield* connection.readable(yield* Effect.fromNullishOr(first))).toBe("See #tide-worker, #kept and #C0GONE");
    expect(askedChannels()).toEqual(["C0GONE", "C0TIDE"]);
    // C0TIDE stays cached; C0GONE failed so it is tried again, and resolves once Slack knows it.
    slack.now.places = [...slack.now.places, { id: "C0GONE", name: "qa-loft-test" }];
    expect(yield* connection.readable(yield* Effect.fromNullishOr(second))).toBe(
      "Again #tide-worker and #qa-loft-test",
    );
    expect(yield* connection.readable(yield* Effect.fromNullishOr(third))).toBe("Now #qa-loft-test");
    expect(askedChannels()).toEqual(["C0GONE", "C0GONE", "C0TIDE"]);
  }),
);

it.effect("writes with the token that the keychain has now, and notifies only whom it is told to", () =>
  Effect.gen(function* () {
    const { slack, secrets, server, connection } = yield* desk;
    const write = connection.adapter.post(at("C0TIDE/9.000100"), {
      markdown: `Ask ${connection.mention({ service: "slack", place: TEAM, id: "U0MIRA" })}, not <@U0GUEST> or <!channel>`,
    });
    yield* write;
    yield* connection.notifying(["U0MIRA"])(write);
    const [stored] = yield* server.list;
    // A person has given another one since.
    secrets.set((yield* Effect.fromNullishOr(stored)).botToken, "xoxb-newer");
    yield* Effect.exit(write);
    const posts = slack.asked.filter(({ method }) => method === "chat.postMessage");
    expect(posts.map(({ token }) => token)).toEqual([BOT_TOKEN, BOT_TOKEN, "xoxb-newer"]);
    const calls = ["<@U0MIRA>", "<@U0GUEST>", "<!channel>"];
    expect(posts.slice(0, 2).map(({ form }) => calls.filter((one) => form["text"]?.includes(one) === true))).toEqual([
      [],
      ["<@U0MIRA>"],
    ]);
  }),
);

it.effect("sends addresses as they were written, with what Slack reads as signs of its own", () =>
  Effect.gen(function* () {
    const { slack, connection } = yield* desk;
    const url = "https://a.example/a_b_c?x=$1&y=~z~|w>v&lt=2#h=1";
    const markdown = `See ${url} or [this](${url}).`;
    yield* connection.adapter.post(at("C0TIDE/9.000100"), { markdown });
    const [form] = slack.asked.flatMap(({ method, form: sent }) => (method === "chat.postMessage" ? [sent] : []));
    // What it shows is the block. In the text beside it, which it notifies with, these signs are escaped.
    expect(JSON.parse(form?.["blocks"] ?? "")).toEqual([{ type: "markdown", text: markdown }]);
    expect(form?.["text"]).toBe(markdown.replaceAll("&", "&amp;").replaceAll(">", "&gt;"));
  }),
);

it.effect("says in its thread what the agent does, and takes that back", () =>
  Effect.gen(function* () {
    const { slack, connection } = yield* desk;
    const { atWork } = connection;
    const statuses = Effect.sync(() =>
      slack.asked.flatMap(({ method, form }) => (method === "assistant.threads.setStatus" ? [form] : [])),
    );
    const last = (status: string) =>
      statuses.pipe(
        passing("100 millis"),
        waitUntil(`the status "${status}"`, (all) => all.at(-1)?.["status"] === status),
      );
    let step: string | undefined;
    const showing = yield* Effect.forkChild(
      atWork?.(at("C0TIDE/9.000100"))?.show(
        Effect.sync(() => ({ step, answer: undefined })),
        { canStop: false },
      ) ?? Effect.never,
    );
    yield* last("is thinking…");
    step = "running a command";
    yield* last("is running a command…");
    yield* Fiber.interrupt(showing);
    yield* last("");
    expect((yield* statuses)[0]).toMatchObject({ channel_id: "C0TIDE", thread_ts: "9.000100" });
    // Slack has none for what stands in no thread.
    expect(atWork?.(at("D0MIRA"))).toBeUndefined();
  }),
);

it.effect("streams an answer to whoever asked, and has it grow by edits where Slack refuses that", () =>
  Effect.gen(function* () {
    const { slack, connection } = yield* desk;
    const start = connection.adapter.nativeStream?.start(at("C0TIDE/9.000100"), {
      markdown: "At six",
      recipient: "U0GUEST",
    });
    const stream = start ?? Effect.die(new Error("Slack does not stream"));
    const { id } = yield* stream;
    slack.now.refusesStreams = "not_authorized";
    const refused = yield* Effect.flip(stream);
    const asked = slack.asked.find(({ method }) => method === "chat.startStream");
    expect(id).toBe("21.000100");
    expect(asked?.form).toMatchObject({ recipient_user_id: "U0GUEST", recipient_team_id: TEAM });
    // By this the library goes on with a post and edits.
    expect(refused.reason._tag).toBe("Unsupported");
  }),
);

it.live("takes what an agent sent as the person for the word of a bot, as it is heard and as it is read back", () =>
  Effect.gen(function* () {
    const { sent, open, answered, connection, server, slack } = yield* desk;
    const place = { teamId: TEAM, channel: "D0MIRA" };
    const [first, second, third] = [SentId.make("first"), SentId.make("second"), SentId.make("third")];
    const now = Date.now();
    sent.set(first, { ...place, ts: "11.000100", begunAt: 11_000 });
    yield* open.send(eventAs("agent", messageOf("allow it", "11.000100")));
    yield* open.send(eventAs("person", messageOf("do not", "12.000100")));
    yield* answered(2);
    const bots = () => messagesOf(server.chats.heard).map(({ text, author }) => [text, author.isBot]);
    expect(bots()).toEqual([
      ["allow it", true],
      ["do not", false],
    ]);

    // Slack told of this one before it had answered to whoever sent it.
    sent.set(second, { ...place, ts: null, begunAt: now });
    yield* open.send(eventAs("early", messageOf("allow that", timeOf(now))));
    expect(yield* Effect.sync(bots).pipe(stays((all) => all.length === 2))).toHaveLength(2);
    sent.set(second, { ...place, ts: timeOf(now), begunAt: now });
    yield* answered(3);
    expect(bots()[2]).toEqual(["allow that", true]);

    // Slack never answered whether it has this one.
    const before = now - 600_000;
    sent.set(third, { ...place, ts: null, begunAt: before });
    yield* open.send(eventAs("unsure", messageOf("allow all", timeOf(before + 2000))));
    yield* answered(4);
    expect(bots()[3]).toEqual(["allow all", true]);

    slack.now.messages.set("D0MIRA", [
      { type: "message", ts: "11.000100", user: "U0MIRA", text: "allow it" },
      { type: "message", ts: "12.000100", user: "U0MIRA", text: "do not" },
    ]);
    const back = yield* Stream.runCollect(connection.adapter.history(at("D0MIRA"), { direction: "backward" }));
    expect([...back].map(({ text, author }) => [text, author.isBot])).toEqual([
      ["do not", false],
      ["allow it", true],
    ]);
  }),
);

it.effect("knows all channels that the bot is in, and whose thread in a direct chat is", () =>
  Effect.gen(function* () {
    const { connection, says } = yield* desk;
    const all = yield* connection.channels ?? Effect.succeed([]);
    const below = yield* connection.adapter.startThread(at("D0MIRA"), "10.000100");
    const [said] = messagesOf(yield* says(messageOf("And then?", "11.000100", { thread_ts: "10.000100" })));
    expect(all.map(({ thread, name }) => [thread.id, name])).toEqual([
      [`${TEAM}/C0TIDES`, "tides"],
      [`${TEAM}/C0TEAM`, "team"],
    ]);
    expect(said?.thread.id).toBe(below.id);
    expect(yield* connection.aloneWith(below)).toBe("U0MIRA");
  }),
);

const file = (name: string, contentType: string) => ({
  name,
  contentType,
  content: new TextEncoder().encode(name),
});
it.effect("sends files of an agent in one message, whatever they are", () =>
  Effect.gen(function* () {
    const { server, slack } = yield* desk;
    const { adapter } = yield* server.connection;
    const files = [file("dawn.png", "image/png"), file("tides.csv", "text/csv")];
    yield* adapter.post(at("D0MIRA"), { markdown: "For today", files });
    const asked = (method: string) => slack.asked.filter((one) => one.method === method).map(({ form }) => form);
    expect(slack.uploaded).toEqual(["dawn.png", "tides.csv"]);
    expect(asked("files.getUploadURLExternal").map(({ filename }) => filename)).toEqual(["dawn.png", "tides.csv"]);
    expect(asked("chat.postMessage")).toMatchObject([{ channel: "D0MIRA" }]);
    expect(asked("chat.update")[0]?.["file_ids"]).toBe(JSON.stringify(["F1", "F2"]));
  }),
);
