import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { BOT_TOKEN, TEAM } from "../src/testing/fakeSlack.ts";
import { ZONE, makeSlackHere } from "./slackHere.ts";
import { onlyIn } from "@loft/domain/Zones";

// Who is in a workspace, for contacts and behind `@`.

const desk = Effect.gen(function* () {
  const here = yield* makeSlackHere;
  // People can be found also where nobody has chats.
  const server = yield* here.startWithoutChats;
  const workspace = yield* server.save(yield* here.bySocket());
  const people = yield* server.people;
  const [at] = yield* people.list;
  const lists = () => here.slack.asked.filter(({ method }) => method === "users.list").length;
  return { here, server, workspace, people, at: yield* Effect.fromNullishOr(at), lists };
});

it.effect("is offered in the zone of its workspace, and not while that is turned off", () =>
  Effect.gen(function* () {
    const { here, people, at, workspace } = yield* desk;
    expect(at).toEqual({
      key: workspace.id,
      name: "acme",
      credential: workspace.botToken,
      zones: onlyIn(ZONE),
      problem: null,
    });
    here.off.add(`slack:${TEAM}`);
    expect(yield* people.list).toEqual([]);
    expect((yield* Effect.flip(people.search(at, "mira"))).detail).toContain("turned off");
  }),
);

it.effect("finds people by the beginnings of their names, on all pages, and nobody who has left", () =>
  Effect.gen(function* () {
    const { here, people, at } = yield* desk;
    const { users } = here.slack.now;
    const guest = users.get("U0GUEST");
    users.set("U0GONE", { ...guest, id: "U0GONE", name: "mirabel", deleted: true } as NonNullable<typeof guest>);
    const found = (words: string) => Effect.map(people.search(at, words), (all) => all.map(({ id }) => id));
    expect(yield* people.search(at, "mi")).toEqual([
      { service: "slack", place: TEAM, placeName: "acme", id: "U0MIRA", handle: "mira", name: "Mira K", isBot: false },
    ]);
    expect(yield* found("k mir")).toEqual(["U0MIRA"]);
    expect(yield* found("ira")).toEqual([]);
    // People before bots, whatever they are called.
    expect(yield* found("the")).toEqual(["U0GRID", "U0GUEST", "U0HERE", "U0ROBIN", "U0APP", "U0LOFT"]);
  }),
);

it.effect("reads who is there only for somebody who searches, and once in an hour", () =>
  Effect.gen(function* () {
    const { people, at, lists } = yield* desk;
    expect(lists()).toBe(0);
    yield* people.search(at, "mi");
    const once = lists();
    yield* people.search(at, "mir");
    expect(once).toBeGreaterThan(1);
    expect(lists()).toBe(once);
    yield* TestClock.adjust("61 minutes");
    yield* people.search(at, "mira");
    expect(lists()).toBe(2 * once);
  }),
);

it.effect("says why it finds nobody, and asks again the next time", () =>
  Effect.gen(function* () {
    const { here, people, at } = yield* desk;
    here.slack.now.refusesBot = "token_revoked";
    expect((yield* Effect.flip(people.search(at, "mira"))).detail).toBe("This token was taken back in Slack");
    here.slack.now.refusesBot = undefined;
    expect(yield* people.search(at, "mira")).toHaveLength(1);
  }),
);

it.effect("asks with the token that a workspace has now", () =>
  Effect.gen(function* () {
    const { here, server, people, at, workspace } = yield* desk;
    yield* people.search(at, "mira");
    here.slack.now.team = "acme & co";
    yield* server.save({ ...(yield* here.bySocket()), id: workspace.id });
    expect(yield* people.search(at, "mira")).toMatchObject([{ placeName: "acme & co" }]);
    expect(here.slack.asked.at(-1)?.token).toBe(BOT_TOKEN);
  }),
);

it.effect("looks somebody up by their ID, but nobody of another workspace", () =>
  Effect.gen(function* () {
    const { people, at } = yield* desk;
    const lookUp = (id: string, place = TEAM) => people.lookUp(at, { service: "slack", place, id });
    expect(yield* lookUp("U0MIRA")).toMatchObject({ name: "Mira K", handle: "mira" });
    expect(yield* lookUp("U0NOBODY")).toBeUndefined();
    expect(yield* lookUp("U0MIRA", "T0ELSE")).toBeUndefined();
    // The bot is nobody whom Loft could take for the person.
    expect(yield* people.me(at)).toBeUndefined();
    expect(people.write({ service: "slack", place: TEAM, id: "U0MIRA" }, "Mira")).toBe("<@U0MIRA>");
  }),
);
