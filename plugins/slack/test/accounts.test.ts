import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { credentialRefOf } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import type { ProjectId } from "@loft/domain/Project";
import { Equipment } from "@loft/plugin/server/Equipment";
import { CredentialMissing, Keychain } from "@loft/plugin/server/Keychain";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import { makePluginHost } from "@loft/plugin/testing/pluginHost";
import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { ACCOUNTS } from "../src/Account.ts";
import type { Account, AccountId } from "../src/Account.ts";
import { Accounts } from "../src/server/Accounts.ts";
import { AccountsLive } from "../src/server/AccountsLive.ts";
import type { StoredAccount } from "../src/server/AccountStore.ts";
import { accountStoreTest } from "../src/server/AccountStoreTest.ts";
import { accountTools, namedChannels } from "../src/server/accountTools.ts";
import { SentStore } from "../src/server/SentStore.ts";
import type { SentId } from "../src/server/SentStore.ts";
import { sentStoreTest } from "../src/server/SentStoreTest.ts";
import type { SentRow } from "../src/server/SentStoreTest.ts";
import { slackHttpAt } from "../src/server/slackHttp.ts";
import { BOT_TOKEN, startSlack, USER_TOKEN } from "../src/testing/fakeSlack.ts";
import { PLUGIN } from "../src/Workspace.ts";

const HARBOUR = "https://acme.slack.com/archives";
/** The first message of a thread in #tide-worker, and what stands in the channel after it. */
const THREAD = `${HARBOUR}/C0TIDE/p1789143307000100`;
const WITH_ROBIN = `${HARBOUR}/D0ROBIN/p1789143307000100`;
const WITH_SEVERAL = `${HARBOUR}/C0MANY/p1789143307000100`;
const answerAt = (time: string) => `${HARBOUR}/C0TIDE/p${time}?thread_ts=1789143307.000100&cid=C0TIDE`;
const mentionOf = (channel: string) => `acme.slack.com/${channel}/1789143307.000100`;

/** The person in Slack without a server of Loft: the plugin's service and tools as they are, up to a made-up Slack. */
const desk = Effect.gen(function* () {
  const slack = yield* startSlack();
  const host = yield* makePluginHost(PLUGIN);
  const rows = new Map<AccountId, StoredAccount>();
  const sent = new Map<SentId, SentRow>();
  const tokens = new Map<CredentialRef, string>();
  const off = new Set<string>();
  /** The accounts that are for the zone of a project, and those of them that its agents have. */
  const [within, here] = [new Map<ProjectId, ReadonlyArray<Account>>(), new Map<ProjectId, ReadonlyArray<Account>>()];
  const instances = (of: typeof here, id: ProjectId) =>
    Effect.sync(() =>
      (of.get(id) ?? [])
        .filter((one) => !off.has(`${ACCOUNTS} ${one.id}`))
        .map(({ id: row, name }, at) => ({ kind: PLUGIN, name, row, isMain: at === 0 })),
    );
  /** Whether what was sent cannot be written down any more. */
  const broken = { isSo: false };
  const around = Layer.mergeAll(
    accountStoreTest(rows),
    Layer.effect(
      SentStore,
      Effect.map(SentStore, (store) => ({
        ...store,
        done: (...said) =>
          Effect.suspend(() => (broken.isSo ? Effect.die(new Error("It breaks")) : store.done(...said))),
      })),
    ).pipe(Layer.provide(sentStoreTest(sent))),
    WithoutDatabase,
    host.layer,
    Layer.mock(Equipment, {
      within: (id) => instances(within, id),
      here: (id) => instances(here, id),
      forget: () => Effect.void,
    }),
    Layer.mock(TurnedOff, {
      has: (row, page) => Effect.sync(() => off.has(`${page} ${row}`)),
      forget: (row, page) => Effect.sync(() => void off.delete(`${page} ${row}`)),
    }),
    Layer.mock(Keychain, {
      read: (ref) => {
        const token = tokens.get(ref);
        return token === undefined
          ? Effect.fail(new CredentialMissing({ ref, detail: "There is no such credential" }))
          : Effect.succeed({ token: Redacted.make(token), username: null, connection: null });
      },
    }),
    Layer.provide(slackHttpAt(`${slack.origin}/`), NodeHttpClient.layerUndici),
  );
  const services = yield* Layer.build(accountTools.pipe(Layer.provideMerge(AccountsLive), Layer.provide(around)));
  const accounts = Context.get(services, Accounts);

  const tokenOf = (token = USER_TOKEN) =>
    Effect.sync(() => {
      const ref = credentialRefOf(`slack-${tokens.size}`);
      tokens.set(ref, token);
      return ref;
    });
  const add = Effect.fnUntraced(function* ({ token = USER_TOKEN, readsDirect = false } = {}) {
    return yield* accounts.add({ credential: yield* tokenOf(token), readsDirect });
  });
  const threadWith = Effect.fnUntraced(function* (all: ReadonlyArray<Account>, areHere = true) {
    const thread = yield* host.thread();
    within.set(thread.projectId, all);
    here.set(thread.projectId, areHere ? all : []);
    return thread;
  });
  return { slack, host, accounts, sent, broken, off, add, threadWith };
});

it.live("takes only a token that is the person's own, and that may do all that it has to", () =>
  Effect.gen(function* () {
    const { slack, accounts, add } = yield* desk;
    const refused = Effect.fnUntraced(function* (wanted: Parameters<typeof add>[0]) {
      return (yield* Effect.flip(add(wanted))).detail;
    });
    const { now } = slack;
    const all = now.userScopes;
    const others = [yield* refused({ token: "xoxp-other" }), yield* refused({ token: BOT_TOKEN })];
    now.userScopes = all.filter((scope) => scope !== "groups:history");
    others.push(yield* refused({}));
    // Slack lets a person leave out what is of direct chats.
    now.userScopes = all.filter((scope) => !/^m?p?im:|\.m?p?im$/.test(scope) || scope === "im:write");
    others.push(yield* refused({ readsDirect: true }));
    const added = yield* add();
    const later = yield* Effect.flip(accounts.change({ id: added.id, readsDirect: true }));
    now.userScopes = all;
    yield* accounts.change({ id: added.id, readsDirect: true });

    expect(others).toEqual([
      "User OAuth Token: Slack does not know this token",
      "This is the token of the bot. Yours is beside it, and begins with xoxp-.",
      expect.stringContaining("has to: groups:history. Add"),
      expect.stringMatching(/has to: .*search:read\.im/),
    ]);
    expect(later.detail).toContain("im:history");
    expect(added).toMatchObject({ name: "acme", team: "acme", url: "https://acme.slack.com/", person: "mira" });
    expect(yield* accounts.list).toEqual([{ ...added, readsDirect: true }]);
  }),
);

it.live("reads a thread by its link, and a channel by its name, as others' words with who wrote them", () =>
  Effect.gen(function* () {
    const { host, add, threadWith } = yield* desk;
    const thread = yield* threadWith([yield* add()]);
    const read = Effect.fnUntraced(function* (input: object) {
      return JSON.parse((yield* host.use(thread, "slack__read", input)).text);
    });
    const answer = { by: "Mira K", isPerson: true, at: "2026-09-11T16:16:40.000Z", text: "After six, @The U0HERE" };
    const first = { by: "The U0HERE", at: "2026-09-11T16:15:07.000Z", text: "When do we deploy the **worker**?" };
    expect(yield* read({ at: THREAD })).toEqual({
      place: "#tide-worker",
      messages: [
        { ...first, url: THREAD },
        { ...answer, url: `${HARBOUR}/C0TIDE/p1789143400000100?thread_ts=1789143307.000100&cid=C0TIDE` },
      ],
    });
    // A link to an answer is of its thread.
    const below = yield* read({ at: `${HARBOUR}/C0TIDE/p1789143400000100?thread_ts=1789143307.000100&cid=C0TIDE` });
    expect(below.messages).toHaveLength(2);

    const last = yield* read({ at: "#tide-worker" });
    expect(last.messages).toMatchObject([{ text: "Good morning", files: ["tides.pdf"] }]);
    const before = yield* read({ at: "tide-worker", next: last.next });
    expect(before).toEqual({ place: "#tide-worker", messages: [{ ...first, url: THREAD, replies: 1 }] });
    expect(yield* host.use(thread, "slack__read", { at: "#nowhere" })).toMatchObject({
      isError: true,
      text: expect.stringContaining("in no channel #nowhere"),
    });
  }),
);

it.live("resolves empty-label channel mentions when reading messages as the person", () =>
  Effect.gen(function* () {
    const { slack, host, add, threadWith } = yield* desk;
    const thread = yield* threadWith([yield* add()]);
    slack.now.messages.set("G0CRANE", [
      { ts: "1789143500.000100", user: "U0MIRA", text: "See <#C0TIDE|>, <#C0GONE|> and <#D0ROBIN|>" },
    ]);
    const read = JSON.parse((yield* host.use(thread, "slack__read", { at: "#crane" })).text);
    expect(read.messages).toMatchObject([{ text: "See #tide-worker, #C0GONE and #D0ROBIN" }]);
  }),
);

it.live("keeps direct chats from agents until the person lets them, however they are asked for", () =>
  Effect.gen(function* () {
    const { slack, host, accounts, add, threadWith } = yield* desk;
    const account = yield* add();
    const thread = yield* threadWith([account]);
    const ways = [
      () => host.use(thread, "slack__read", { at: WITH_ROBIN }),
      () => host.use(thread, "slack__read", { at: WITH_SEVERAL }),
      () => host.readMention(thread, "message", mentionOf("D0ROBIN")),
      () => host.readMention(thread, "message", mentionOf("C0MANY")),
    ];
    for (const way of ways) {
      expect(yield* way()).toMatchObject({ isError: true, text: expect.stringContaining("no direct chats") });
    }
    // Slack is not asked for them, and what it says of them all the same is not told.
    const search = () => host.use(thread, "slack__search", { query: "between" });
    expect(JSON.parse((yield* search()).text)).toEqual({ messages: [] });
    const askedFor = () =>
      slack.asked.findLast(({ method }) => method === "assistant.search.context")?.form["channel_types"];
    expect(askedFor()).not.toMatch(/im/);
    expect(slack.asked.filter(({ method }) => method === "conversations.replies")).toEqual([]);

    yield* accounts.change({ id: account.id, readsDirect: true });
    for (const way of ways) {
      expect(yield* way()).toMatchObject({ isError: false, text: expect.stringContaining("between the") });
    }
    expect(JSON.parse((yield* search()).text).messages).toHaveLength(2);
    expect(askedFor()).toContain("mpim");
  }),
);

it.live("finds messages and the channels that the person is in", () =>
  Effect.gen(function* () {
    const { host, add, threadWith } = yield* desk;
    const thread = yield* threadWith([yield* add()]);
    const found = JSON.parse((yield* host.use(thread, "slack__search", { query: "deploy" })).text);
    expect(found.messages).toMatchObject([{ place: "#tide-worker", by: "Somebody", url: THREAD }]);
    const channels = Effect.fnUntraced(function* (input: object) {
      return JSON.parse((yield* host.use(thread, "slack__find", input)).text).channels.map(
        ({ place }: { readonly place: string }) => place,
      );
    });
    expect(yield* channels({})).toEqual(["#tide-worker", "#crane"]);
    expect(yield* channels({ words: "crane" })).toEqual(["#crane"]);
    // Those of that name come before those that are about it.
    expect(yield* channels({ words: "tide" })).toEqual(["#tide-worker", "#crane"]);
  }),
);

it.live("has agents read only with accounts of their conversation, and with none that is turned off", () =>
  Effect.gen(function* () {
    const { host, accounts, off, add, threadWith } = yield* desk;
    const account = yield* add();
    const [without, spoken, thread] = [
      yield* threadWith([]),
      yield* threadWith([account], false),
      yield* threadWith([account]),
    ];
    const link = mentionOf("C0TIDE");
    const strange = { isError: true, text: expect.stringContaining("no account at acme.slack.com") };
    expect(yield* host.use(without, "slack__read", { at: THREAD })).toMatchObject(strange);
    expect(yield* host.readMention(without, "message", link)).toMatchObject(strange);
    // What the person speaks of may be read where they could use the account.
    expect(yield* host.readMention(spoken, "message", link)).toMatchObject({ isError: false });
    expect(yield* host.readMention(thread, "message", "evil.example/C0TIDE")).toMatchObject({ isError: true });

    // Nothing of direct chats, not even that there are some.
    expect(yield* namedChannels(accounts)).toEqual([
      { host: "acme.slack.com", id: "C0TIDE", name: "#tide-worker" },
      { host: "acme.slack.com", id: "G0CRANE", name: "#crane" },
    ]);

    off.add(`${ACCOUNTS} ${account.id}`);
    expect((yield* Effect.flip(accounts.as(account.id))).detail).toBe("Slack in acme is turned off in Settings.");
    expect(yield* namedChannels(accounts)).toEqual([]);
    yield* accounts.remove(account.id);
    expect([yield* accounts.list, [...off]]).toEqual([[], []]);
  }),
);

it.live("tells an agent when to come back, and the person when to sign in again", () =>
  Effect.gen(function* () {
    const { slack, host, accounts, add, threadWith } = yield* desk;
    const { now } = slack;
    const account = yield* add();
    const thread = yield* threadWith([account]);
    const said = Effect.fnUntraced(function* () {
      const { text } = yield* host.use(thread, "slack__search", { query: "deploy" });
      const [status] = yield* accounts.statuses;
      return { text, state: status?.status.state._tag };
    });
    now.limits = 40;
    const limited = yield* said();
    now.limits = undefined;
    now.refusesPerson = "token_revoked";
    const revoked = yield* said();
    now.refusesPerson = undefined;
    expect(limited).toEqual({ text: expect.stringContaining("Try again in 40 seconds"), state: "Well" });
    expect(revoked).toEqual({ text: expect.stringContaining("taken back in Slack"), state: "Broken" });
    expect((yield* said()).state).toBe("Well");
  }),
);

it.live("sends as the person what they agreed to, into the thread of the message that it answers", () =>
  Effect.gen(function* () {
    const { slack, host, sent, add, threadWith } = yield* desk;
    const thread = yield* threadWith([yield* add()]);
    const input = { to: THREAD, text: " After *six* " };
    const [letter] = yield* host.intended(thread, "slack__send", input);
    expect(letter).toEqual({
      target: "acme#tide-worker",
      detail: "After *six*",
      letter: {
        service: "Slack",
        to: "#tide-worker",
        within: "acme",
        as: "mira",
        answers: { by: "The U0HERE", text: "When do we deploy the **worker**?" },
      },
    });
    expect(JSON.parse((yield* host.use(thread, "slack__send", input)).text)).toEqual({
      url: answerAt("1789143600000100"),
    });
    const changed = JSON.parse((yield* host.use(thread, "slack__send", input, "At seven")).text);
    expect(changed).toEqual({ url: answerAt("1789143600000200"), changed: "At seven" });
    const posted = slack.asked.filter(({ method }) => method === "chat.postMessage");
    expect(posted.map(({ token, form }) => [token, form])).toEqual([
      [USER_TOKEN, { channel: "C0TIDE", thread_ts: "1789143307.000100", markdown_text: "After *six*" }],
      [USER_TOKEN, { channel: "C0TIDE", thread_ts: "1789143307.000100", markdown_text: "At seven" }],
    ]);
    expect([...sent.values()].map(({ ts }) => ts)).toEqual(["1789143600.000100", "1789143600.000200"]);

    // An agent that reads it later does not take it for the person's own words.
    const { messages } = JSON.parse((yield* host.use(thread, "slack__read", { at: THREAD })).text);
    expect(messages.map((one: object) => ["isPerson" in one, "isAgent" in one])).toEqual([
      [false, false],
      [true, false],
      [false, true],
      [false, true],
    ]);
  }),
);

it.live("names a direct chat to policies by whom it is with, and tells the person only what they let agents read", () =>
  Effect.gen(function* () {
    const { host, accounts, add, threadWith } = yield* desk;
    const account = yield* add();
    const thread = yield* threadWith([account]);
    const letterFor = Effect.fnUntraced(function* (to: string) {
      return (yield* host.intended(thread, "slack__send", { to, text: "Hello" }))[0];
    });
    const closed = yield* letterFor(WITH_ROBIN);
    yield* accounts.change({ id: account.id, readsDirect: true });
    const open = yield* letterFor(WITH_ROBIN);
    // Whoever takes the name of somebody does not get their leave.
    expect([closed?.target, open?.target]).toEqual(["acme/U0ROBIN", "acme/U0ROBIN"]);
    expect(closed?.letter).toMatchObject({ to: "The U0ROBIN" });
    expect(closed?.letter).not.toHaveProperty("answers");
    expect(open?.letter).toMatchObject({ answers: { text: "between the two of us" } });
  }),
);

it.live("finds people by name, and starts a direct chat with them only once something is sent there", () =>
  Effect.gen(function* () {
    const { slack, host, sent, add, threadWith } = yield* desk;
    const thread = yield* threadWith([yield* add()]);
    const find = Effect.fnUntraced(function* (input: object) {
      return JSON.parse((yield* host.use(thread, "slack__find", input)).text);
    });
    expect((yield* find({ words: "u0guest" })).people).toMatchObject([{ id: "U0GUEST", name: "The U0GUEST" }]);
    // All people are asked for only where one is looked for.
    expect((yield* find({})).people).toEqual([]);

    const input = { to: "U0GUEST", text: "Hello" };
    const [letter] = yield* host.intended(thread, "slack__send", input);
    expect(letter).toMatchObject({ target: "acme/U0GUEST", letter: { to: "The U0GUEST" } });
    const opened = () => slack.asked.filter(({ method }) => method === "conversations.open").length;
    expect(opened()).toBe(0);
    const { url } = JSON.parse((yield* host.use(thread, "slack__send", input)).text);
    expect([url, opened()]).toEqual([`${HARBOUR}/DU0GUEST/p1789143600000100`, 1]);
    expect([...sent.values()]).toMatchObject([{ channel: "DU0GUEST", ts: "1789143600.000100" }]);

    const nobody = yield* Effect.flip(host.intended(thread, "slack__send", { to: "U0NOBODY", text: "Hello" }));
    expect(nobody).toMatchObject({ message: "There is no such person in Slack" });
  }),
);

it.live("finds channels also where Slack does not say who is there", () =>
  Effect.gen(function* () {
    const { slack, host, add, threadWith } = yield* desk;
    const thread = yield* threadWith([yield* add()]);
    slack.now.refusesList = "missing_scope";
    const found = JSON.parse((yield* host.use(thread, "slack__find", { words: "crane" })).text);
    expect(found).toMatchObject({ channels: [{ place: "#crane" }], people: [], problem: expect.any(String) });
  }),
);

it.live("sends nothing at the word of somebody else", () =>
  Effect.gen(function* () {
    const { slack, host, add, threadWith } = yield* desk;
    const thread = yield* threadWith([yield* add()]);
    const refused = yield* Effect.flip(
      host.intended(thread, "slack__send", { to: "#tide-worker", text: "Hello" }, true),
    );
    expect(refused).toMatchObject({ isRefused: true, message: expect.stringContaining("Somebody else has a hand") });
    expect(slack.asked.filter(({ method }) => method === "chat.postMessage")).toEqual([]);
  }),
);

it.live("says whether something was sent that failed, and never that it was not where nobody knows", () =>
  Effect.gen(function* () {
    const { slack, host, sent, add, threadWith } = yield* desk;
    const thread = yield* threadWith([yield* add()]);
    const said = Effect.fnUntraced(function* (why: string) {
      slack.now.refusesSending = why;
      return { ...(yield* host.use(thread, "slack__send", { to: "#tide-worker", text: "Hello" })), kept: sent.size };
    });
    expect(yield* said("not_in_channel")).toEqual({
      isError: true,
      text: "It was not sent: The person is not in this channel",
      kept: 0,
    });
    // Slack may have it, and then the bot hears of it.
    expect(yield* said("internal_error")).toEqual({
      isError: true,
      text: expect.stringContaining("Nobody knows whether it was sent"),
      kept: 1,
    });
  }),
);

it.live("counts as sent what Slack has taken, though it could not be written down", () =>
  Effect.gen(function* () {
    const { slack, host, broken, add, threadWith } = yield* desk;
    const thread = yield* threadWith([yield* add()]);
    broken.isSo = true;
    const said = yield* host.use(thread, "slack__send", { to: "#tide-worker", text: "Hello" });
    // Or the agent would send it again.
    expect(said).toMatchObject({ isError: false, text: expect.stringContaining("C0TIDE/p1789143600000100") });
    expect(slack.asked.filter(({ method }) => method === "chat.postMessage")).toHaveLength(1);
  }),
);
