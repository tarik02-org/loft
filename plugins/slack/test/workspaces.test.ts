import { passing, stays, waitFor, waitUntil } from "@loft/domain/testing/waiting";
import type { ConnectionStatus } from "@loft/domain/ConnectionStatus";
import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { NOT_REACHED } from "../src/server/Workspaces.ts";
import { APP_TOKEN, BOT_TOKEN, messageOf, SIGNING_SECRET, TEAM } from "../src/testing/fakeSlack.ts";
import { makeSlackHere } from "./slackHere.ts";

// How a workspace is added, heard and lost. What is heard is in `heard.test.ts`.

const desk = Effect.gen(function* () {
  const here = yield* makeSlackHere;
  return { here, server: yield* here.start };
});
type Here = Effect.Success<typeof makeSlackHere>;
const openIn = ({ slack }: Here) => Effect.sync(() => slack.sockets.filter(({ isOpen }) => isOpen).length);

it.effect("is added only with tokens that fit, and says what is wrong with others", () =>
  Effect.gen(function* () {
    const { here, server } = yield* desk;
    const { now } = here.slack;
    const refused = Effect.fnUntraced(function* (tokens: Parameters<Here["bySocket"]>[0] = {}) {
      return (yield* Effect.flip(server.save(yield* here.bySocket(tokens)))).detail;
    });
    const wrong = [yield* refused({ bot: "xoxb-other" }), yield* refused({ app: BOT_TOKEN })];
    now.isPerson = true;
    wrong.push(yield* refused());
    now.isPerson = false;
    const { scopes } = now;
    now.scopes = scopes.filter((scope) => scope !== "users:read");
    wrong.push(yield* refused());
    now.scopes = scopes;
    now.refusesInfo = "account_inactive";
    wrong.push(yield* refused());
    now.refusesInfo = undefined;
    // An app from before reactions goes on as it was.
    now.scopes = scopes.filter((scope) => !scope.startsWith("reactions:"));
    const before = yield* server.shown;
    const added = yield* server.save(yield* here.bySocket());
    const seen = { wrong, before, added, again: yield* refused() };
    now.scopes = scopes;
    expect(seen.wrong).toEqual([
      "Bot token: Slack does not know this token",
      "This is no app-level token. It begins with xapp-.",
      "This is the token of a person. The one of the bot begins with xoxb-.",
      "The app may not do all that it has to: users:read. Add these in Slack, and install it again.",
      "Bot token: The app was taken out of this workspace, or the workspace is gone",
    ]);
    expect(seen.before).toEqual([]);
    expect(seen.added).toMatchObject({ name: "acme", teamId: TEAM, way: "socket", address: null, problem: null });
    expect(seen.again).toBe("acme is here already. Change that one.");
    // Neither a token nor what requests are signed with is told to anybody.
    expect(JSON.stringify(seen)).not.toMatch(new RegExp(`${BOT_TOKEN}|${APP_TOKEN}|${SIGNING_SECRET}`));
  }),
);

it.effect("is among chats once after a change, and gone at once when it is removed", () =>
  Effect.gen(function* () {
    const { here, server } = yield* desk;
    const wanted = yield* here.bySocket();
    const { id } = yield* server.save(wanted);
    const first = yield* server.connection;
    const open = yield* here.socket();
    yield* server.save({ ...here.byWebhook(wanted.botToken), id });
    const connections = Effect.sync(() => server.chats.now.connections);
    // No time goes by here: it does not wait for another server to take over.
    yield* connections.pipe(
      waitUntil("another connection in its place", ([one]) => one !== undefined && one !== first),
    );
    expect((yield* connections).map((one) => one.id)).toEqual([`slack:${TEAM}`]);
    yield* Effect.sync(() => open.isOpen).pipe(waitUntil("the socket to be closed", (is) => !is));
    yield* server.remove(id);
    yield* connections.pipe(waitUntil("it to be gone", (all) => all.length === 0));
    expect(yield* server.shown).toEqual([]);
  }),
);

it.effect("is not off from the start where one was that a person had turned off", () =>
  Effect.gen(function* () {
    const { here, server } = yield* desk;
    const { id } = yield* server.save(yield* here.bySocket());
    here.off.add(`slack:${TEAM}`).add("slack:T0ELSE");
    yield* server.remove(id);
    expect([...here.off]).toEqual(["slack:T0ELSE"]);
  }),
);

it.effect("is heard at the address that was shown as it was changed to requests, and keeps that and its secret", () =>
  Effect.gen(function* () {
    const { here, server } = yield* desk;
    const wanted = yield* here.bySocket();
    const { id } = yield* server.save(wanted);
    const [first, later] = [yield* server.draft, yield* server.draft];
    const save = (hookKey: string, secret: string | null) =>
      server.save({ ...here.byWebhook(wanted.botToken, hookKey, secret), id });
    const without = yield* Effect.flip(save(first.hookKey, null));
    const saved = yield* save(first.hookKey, SIGNING_SECRET);
    const again = yield* save(later.hookKey, null);
    expect(without.detail).toBe("Enter the signing secret of the app");
    expect(saved.address).toBe(first.address);
    expect(again.address).toBe(first.address);
    expect((yield* server.sealed).map(({ name }) => name)).toEqual([id]);
  }),
);

it.effect("refuses what somebody else has changed or removed meanwhile, and another workspace in its place", () =>
  Effect.gen(function* () {
    const { here, server } = yield* desk;
    const other = yield* here.start;
    const wanted = yield* here.bySocket();
    const { id } = yield* server.save(wanted);
    const both = yield* Effect.forEach([server, other], ({ save }) => Effect.result(save({ ...wanted, id })), {
      concurrency: 2,
    });
    expect(both.map(({ _tag }) => _tag).toSorted()).toEqual(["Failure", "Success"]);
    yield* server.remove(id);
    expect((yield* Effect.flip(other.save({ ...wanted, id }))).detail).toBe("This workspace was removed");
  }),
);

it.effect(
  "is not known to be reached until Slack has come, and says when requests are signed with another secret",
  () =>
    Effect.gen(function* () {
      const { here, server } = yield* desk;
      const { hookKey } = yield* server.draft;
      const early = yield* server.sent(hookKey, messageOf("too early", "10.000100"));
      yield* server.save(here.byWebhook(yield* here.secretOf(BOT_TOKEN), hookKey));
      const problem = Effect.map(server.shown, ([one]) => one?.problem);
      const problems = [yield* problem];
      const asked = yield* server.sent(hookKey, { type: "url_verification", challenge: "3eZb", token: "deprecated" });
      problems.push(yield* problem);
      // That of those before is told only now, when it is not so any more.
      const now = yield* Clock.currentTimeMillis;
      yield* server.turnedAway(hookKey, now - 1);
      problems.push(yield* problem);
      yield* server.turnedAway(hookKey, now + 1);
      problems.push(yield* problem);
      const strange = { ...messageOf("of another app", "11.000100"), api_app_id: "A0ELSE" };
      const other = yield* server
        .sent(hookKey, strange)
        .pipe(waitUntil("somebody to listen", (answer) => answer?._tag !== "Later"));
      const nonsense = yield* server.sent(hookKey, "payload=nonsense");
      expect(early).toBeUndefined();
      expect(asked).toEqual({ _tag: "Said", body: { challenge: "3eZb" } });
      expect(problems).toEqual([
        NOT_REACHED,
        null,
        null,
        "Requests come that are not signed with this signing secret. Enter the one of the app.",
      ]);
      expect([other?._tag, nonsense?._tag]).toEqual(["Said", "Unreadable"]);
      expect(server.chats.heard).toEqual([]);
    }),
);

it.effect("has Slack send again what comes while nobody takes it", () =>
  Effect.gen(function* () {
    const here = yield* makeSlackHere;
    const server = yield* here.startWithoutChats;
    const { hookKey } = yield* server.draft;
    yield* server.save(here.byWebhook(yield* here.secretOf(BOT_TOKEN), hookKey));
    expect(yield* server.sent(hookKey, messageOf("ahoy", "10.000100"))).toEqual({ _tag: "Later" });
  }),
);

it.effect("has one server hold the socket, and another one take over when that stops", () =>
  Effect.gen(function* () {
    const { here, server } = yield* desk;
    yield* server.save(yield* here.bySocket());
    yield* here.socket();
    // Only now, so that it is not the one that has it.
    const second = yield* here.start;
    yield* second.connection;
    // It looks every ten seconds, and the first one says as often that it is there.
    const count = yield* openIn(here).pipe(
      passing("5 seconds"),
      stays((open) => open === 1),
    );
    const before = here.slack.sockets.length;
    yield* server.stop;
    yield* Effect.sync(() => here.slack.sockets.slice(before).filter(({ isOpen }) => isOpen).length).pipe(
      passing("5 seconds"),
      waitUntil("the other one to connect", (open) => open === 1),
    );
    expect(count).toBe(1);
    expect(before).toBe(1);
    yield* openIn(here).pipe(waitUntil("only that one to be open", (open) => open === 1));
  }),
);

it.effect("says what a person has to do, and nothing while Slack is only away", () =>
  Effect.gen(function* () {
    const { here, server } = yield* desk;
    const { now, sockets } = here.slack;
    const problem = Effect.map(server.shown, ([one]) => one?.problem ?? null);
    const own = now.socketsOf;
    now.socketsOf = "A0ELSE";
    const wanted = yield* here.bySocket();
    const { id } = yield* server.save(wanted);
    const other = yield* problem.pipe(waitUntil("a problem", (one) => one !== null));
    const before = sockets.length;
    now.socketsOf = own;
    yield* server.save({ ...wanted, id });
    // Not the one of before, which Loft has just left.
    const open = yield* here.socket(before);
    const { status } = yield* server.connection;
    let last: ConnectionStatus | undefined;
    const until = (tag: ConnectionStatus["state"]["_tag"]) =>
      status.pipe(
        Stream.tap((one) =>
          Effect.sync(() => {
            last = one;
          }),
        ),
        Stream.takeUntil(({ state }) => state._tag === tag),
        Stream.runDrain,
        waitFor(`the workspace to be ${tag}`, () => last),
        Effect.andThen(Effect.sync(() => last)),
      );
    const well = yield* until("Well");
    const problems = [other, yield* problem];
    now.refusesApp = "internal_error";
    yield* open.close;
    const lost = yield* until("Busy");
    problems.push(yield* problem);
    expect(problems).toEqual(["The app-level token and the bot token are of two different apps", null, null]);
    // What was wrong before was of other tokens.
    expect(well?.facts).toEqual([
      { name: "Socket", value: { _tag: "Text", text: "Connected", since: expect.any(Number) } },
    ]);
    expect(lost).toMatchObject({
      state: { _tag: "Busy", says: "Reconnecting" },
      facts: [{ name: "Last trouble", value: { _tag: "Time", until: null } }],
    });
  }),
);

it.effect("says so once Slack does not take the token of the bot any more", () =>
  Effect.gen(function* () {
    const { here, server } = yield* desk;
    yield* server.save(yield* here.bySocket());
    yield* here.socket();
    const problem = Effect.map(server.shown, ([one]) => one?.problem ?? null);
    // That Slack is only away says nothing of the token.
    here.slack.now.refusesBot = "internal_error";
    const tests = () => here.slack.asked.filter(({ method }) => method === "auth.test").length;
    const before = tests();
    yield* Effect.sync(tests).pipe(
      passing("10 minutes"),
      waitUntil("the token to be tested twice more", (count) => count >= before + 2),
    );
    const away = yield* problem;
    here.slack.now.refusesBot = "token_revoked";
    const told = yield* problem.pipe(
      passing("10 minutes"),
      waitUntil("it to be noticed", (one) => one !== null),
    );
    here.slack.now.refusesBot = undefined;
    yield* problem.pipe(
      passing("10 minutes"),
      waitUntil("it to be over", (one) => one === null),
    );
    expect(away).toBeNull();
    expect(told).toBe("Bot token: This token was taken back in Slack");
  }),
);
