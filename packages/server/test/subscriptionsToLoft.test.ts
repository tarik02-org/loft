import { TokenId } from "@loft/domain/Auth";
import { CallId } from "@loft/domain/CallId";
import { mentionHref } from "@loft/domain/Mention";
import type { ProjectId } from "@loft/domain/Project";
import { RequestId } from "@loft/domain/Request";
import type { Ask, Request } from "@loft/domain/Request";
import { LOFT } from "@loft/domain/Subscription";
import type { NewSubscription } from "@loft/domain/Subscription";
import type { Happening, ItemContent, Thread } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { makeEventsHere } from "./support/kits/eventsHere.ts";

// What threads hear of each other, without a server.

const ZONE = ZoneId.make(crypto.randomUUID());
const linkTo = ({ id }: Pick<Thread, "id">) => mentionHref({ kind: "thread", id });
const placeOf = (id: ProjectId) => mentionHref({ kind: "project", id });
const own = (
  event: string,
  about: NewSubscription["arguments"] = {},
): Pick<NewSubscription, "server" | "event" | "arguments"> => ({ server: LOFT, event, arguments: about });
const dataOf = (happenings: ReadonlyArray<Happening>) =>
  happenings.map((one) => (one._tag === "Event" ? JSON.parse(one.data) : one._tag));
const saying = (text: string): ItemContent => ({
  _tag: "Assistant",
  text,
  thinking: "",
  toolCalls: [],
  error: null,
});
const asking = ({ id }: Pick<Thread, "id">, name: string, createdAt: number, more: Partial<Request> = {}): Request => {
  const ask: Ask = { _tag: "Approval", action: { kind: "project.start", target: name, detail: "" } };
  return { id: RequestId.make(name), threadId: id, callId: CallId.make(name), ask, answer: null, createdAt, ...more };
};

/** Two threads of one zone, each in a project of its own inside one. */
const desk = Effect.gen(function* () {
  const here = yield* makeEventsHere();
  const place = yield* here.project({ zoneId: ZONE, name: "Harbour" });
  const inside = Effect.gen(function* () {
    const { id: projectId } = yield* here.project({ zoneId: ZONE, parentId: place.id });
    return yield* here.thread({ projectId });
  });
  return { ...here, server: yield* here.start, place, inside, one: yield* inside, two: yield* inside };
});

it.effect("tells a thread that another one is done, with what it said last, once", () =>
  Effect.gen(function* () {
    const { server, one, two, wanted, says, heard, untold } = yield* desk;
    const made = yield* server.subscribe(one.id, wanted(own("thread.ended", { thread: linkTo(two) })));
    yield* says(two, saying("The tide is out"));
    yield* server.ended(two, false);
    // As a server does that was cut off after it had told.
    yield* server.ended(two, false);
    const [first] = yield* heard(one, 1);
    yield* says(two, saying("And in again"));
    yield* server.ended(two, false);
    expect(made).toMatchObject({ state: { _tag: "Active" }, problem: null });
    expect(first).toMatchObject({ _tag: "Event", server: LOFT, event: "thread.ended", notes: ["Look at it"] });
    expect(dataOf(yield* untold(one.id))).toMatchObject([
      { thread: linkTo(two), title: "Tides", state: "done", text: "The tide is out" },
      { thread: linkTo(two), state: "done", text: "And in again" },
    ]);
  }),
);

it.effect("agent subscriptions only hear family, even inside a project or after a move", () =>
  Effect.gen(function* () {
    const { server, place, one, two, inside, wanted, moveTo, untold } = yield* desk;
    const branch = yield* inside;
    const direct = wanted(own("thread.ended", { thread: linkTo(two) }));
    const all = wanted(own("thread.ended", { project: placeOf(place.id), inside: true }));
    yield* server.subscribe(one.id, direct, CallId.make("one"));
    yield* server.subscribe(one.id, all, CallId.make("all"));
    yield* moveTo(two.projectId, ZONE, branch.projectId);
    yield* server.ended(two, false);
    expect(dataOf(yield* untold(one.id))).toEqual([]);
    const listener = yield* inside;
    expect(yield* Effect.isFailure(server.subscribe(listener.id, direct, CallId.make("later")))).toBe(true);
    const made = yield* server.subscribe(listener.id, { ...direct, until: { events: 1, at: null } });
    expect(yield* Effect.isFailure(server.change(made.id, { moreEvents: 10 }, CallId.make("extend")))).toBe(true);
    yield* server.ended(two, false);
    expect(dataOf(yield* untold(listener.id))).toMatchObject([{ thread: linkTo(two) }]);
  }),
);

it.effect("tells of a failure also whoever only waits for that, and of nothing else", () =>
  Effect.gen(function* () {
    const { server, one, two, inside, wanted, says, untold } = yield* desk;
    const all = yield* inside;
    yield* server.subscribe(one.id, wanted(own("thread.failed", { thread: linkTo(two) })));
    yield* server.subscribe(all.id, wanted(own("thread.ended", { thread: linkTo(two) })));
    yield* server.ended(two, false);
    yield* says(two, { _tag: "Assistant", text: "", thinking: "", toolCalls: [], error: "The model is away" });
    yield* server.ended(two, true);
    expect(dataOf(yield* untold(one.id))).toMatchObject([{ state: "failed" }]);
    expect(yield* untold(all.id)).toHaveLength(2);
  }),
);

it.effect("hears of a project, and of those inside it only if asked for, but never of itself or its own", () =>
  Effect.gen(function* () {
    const { server, place, one, two, thread, subagentOf, wanted, untold } = yield* desk;
    const near = yield* thread({ projectId: place.id });
    const outside = yield* thread();
    const pilot = yield* subagentOf(near, CallId.make("call"));
    yield* server.subscribe(one.id, wanted(own("thread.ended", { project: placeOf(place.id) })));
    yield* server.subscribe(two.id, wanted(own("thread.ended", { project: placeOf(place.id), inside: true })));
    // Its own project, if none is said.
    yield* server.subscribe(near.id, wanted(own("thread.ended")));
    yield* Effect.forEach([outside, two, one, near, pilot], (ended) => server.ended(ended, false));
    const heardOf = (listener: Pick<Thread, "id">) =>
      Effect.map(untold(listener.id), (all) => dataOf(all).map(({ thread: link }) => link));
    expect(yield* heardOf(one)).toEqual([linkTo(near)]);
    expect(yield* heardOf(two)).toEqual([linkTo(one), linkTo(near)]);
    expect(yield* heardOf(near)).toEqual([]);
  }),
);

it.effect("hears nothing any more of what went to a zone that its thread cannot reach", () =>
  Effect.gen(function* () {
    const { server, one, two, wanted, moveTo, untold, inState } = yield* desk;
    const made = yield* server.subscribe(one.id, wanted(own("thread.ended", { thread: linkTo(two) })));
    yield* moveTo(two.projectId, ZoneId.make(crypto.randomUUID()));
    yield* server.ended(two, false);
    expect(yield* untold(one.id)).toEqual([]);
    expect((yield* inState(server, made, "Ended")).state).toMatchObject({ reason: "refused" });
    expect(yield* untold(one.id)).toMatchObject([{ _tag: "Ended", server: LOFT }]);
  }),
);

it.effect("tells once that a thread asks the person, also over a restart, and not what was asked before", () =>
  Effect.gen(function* () {
    const { server, start, one, two, subagentOf, place, wanted, asks, heard, untold } = yield* desk;
    const now = yield* Clock.currentTimeMillis;
    const before = asking(two, "Before", now);
    yield* asks([before]);
    yield* TestClock.adjust("1 second");
    yield* server.subscribe(one.id, wanted(own("thread.asks", { project: placeOf(place.id), inside: true })));
    // Nobody hears of what it asks itself, or its own subagents.
    yield* server.subscribe(two.id, wanted(own("thread.asks", { project: placeOf(place.id), inside: true })));
    const pilot = yield* subagentOf(two, CallId.make("call"));
    yield* TestClock.adjust("1 second");
    const goesOn = {
      ...asking(two, "Unasked", now + 2000),
      ask: { _tag: "Questions", questions: [], isAwaited: false } as const,
    };
    const all = [before, asking(two, "Pier", now + 2000), goesOn];
    yield* asks(all);
    yield* heard(one, 1);
    yield* server.stop;
    yield* start;
    // What a subagent asks waits for the person like all else. What comes behind it shows that the other one is done with it.
    yield* asks([...all, asking(pilot, "Boat", now + 2000), asking(one, "Mast", now + 2000)]);
    yield* heard(one, 2);
    yield* heard(two, 1);
    expect(dataOf(yield* untold(one.id))).toMatchObject([
      { thread: linkTo(two), asks: "leave for project.start on Pier" },
      { thread: linkTo(pilot), asks: "leave for project.start on Boat" },
    ]);
    expect(dataOf(yield* untold(two.id))).toMatchObject([
      { thread: linkTo(one), asks: "leave for project.start on Mast" },
    ]);
  }),
);

it.effect("tells whom a program outside had listen only of what that reaches, and not for what by its name", () =>
  Effect.gen(function* () {
    const { server, place, one, two, inside, wanted, isWrittenTo, asks, heard, untold } = yield* desk;
    const party = { id: TokenId.make("t1"), name: "Watchtower" };
    const secret = yield* inside;
    yield* isWrittenTo(one, party, [place.id, one.projectId, two.projectId]);
    const all = { project: placeOf(place.id), inside: true };
    const refused = yield* Effect.flip(
      server.subscribe(one.id, wanted(own("thread.asks", { thread: linkTo(secret) })), CallId.make("a")),
    );
    const made = yield* server.subscribe(one.id, wanted(own("thread.asks", all)), CallId.make("b"));
    const now = yield* Clock.currentTimeMillis;
    yield* asks([asking(secret, "Hidden", now + 1), asking(two, "Pier", now + 1)]);
    yield* heard(one, 1);
    expect(refused.message).toContain("cannot reach");
    expect(yield* server.markOf(made.id)).toEqual([party]);
    expect(dataOf(yield* untold(one.id))).toMatchObject([{ thread: linkTo(two), asks: "leave for project.start" }]);
  }),
);

it.effect("refuses what cannot be heard, and is over once what it is about is deleted", () =>
  Effect.gen(function* () {
    const { server, one, two, thread, project, wanted, removeProject, inState, untold } = yield* desk;
    const stranger = yield* thread({ projectId: (yield* project({ zoneId: ZoneId.make("elsewhere") })).id });
    const refused = (wants: ReturnType<typeof own>) =>
      Effect.map(Effect.flip(server.subscribe(one.id, wanted(wants))), ({ message }) => message);
    const messages = [
      yield* refused(own("thread.ended", { thread: linkTo(stranger) })),
      yield* refused(own("thread.ended", { thread: linkTo(one) })),
      yield* refused(own("thread.exploded")),
      yield* refused(own("thread.ended", { threat: "x" })),
    ];
    const made = yield* server.subscribe(one.id, wanted(own("thread.ended", { thread: linkTo(two) })));
    yield* removeProject(two.projectId);
    const over = yield* inState(server, made, "Ended");
    expect(messages[0]).toContain("cannot reach");
    expect(messages[1]).toContain("itself");
    expect(messages[2]).toContain("thread.ended, thread.failed, thread.asks");
    expect(messages[3]).toContain("threat");
    expect(over.state).toMatchObject({ reason: "refused" });
    expect(yield* untold(one.id)).toMatchObject([{ _tag: "Ended", server: LOFT }]);
  }),
);

it.effect("is not taken for an MCP server that a person called so", () =>
  Effect.gen(function* () {
    const { server, servers, tracker, thread, project, wanted, heard } = yield* desk;
    const loft = servers.add("loft", tracker.url);
    const { id: projectId } = yield* project({ settings: { equipment: { "mcp/loft": "on" } } });
    const mine = yield* thread({ projectId });
    const other = yield* thread({ projectId });
    const names = yield* Effect.forEach(["loft", "Loft"], (name) => server.named(mine.id, name));
    yield* server.subscribe(mine.id, wanted({ server: loft }));
    yield* server.subscribe(mine.id, wanted(own("thread.ended")));
    tracker.open("one");
    yield* heard(mine, 1);
    yield* server.ended(other, false);
    const all = yield* heard(mine, 2);
    expect(names).toEqual(["loft", "Loft"]);
    expect(all.map((one) => (one._tag === "Event" ? one.server : one._tag))).toEqual(["loft", "Loft"]);
  }),
);

it.effect("ends at the time it was made for", () =>
  Effect.gen(function* () {
    const { server, one, two, wanted, inState, untold } = yield* desk;
    const at = (yield* Clock.currentTimeMillis) + 60_000;
    const until = { events: null, at };
    const made = yield* server.subscribe(one.id, wanted({ ...own("thread.ended", { thread: linkTo(two) }), until }));
    const over = yield* inState(server, made, "Ended");
    yield* server.ended(two, false);
    yield* untold(one.id).pipe(waitUntil("nothing", (all) => all.length === 0));
    expect(over.state).toMatchObject({ reason: "time" });
    expect(yield* Clock.currentTimeMillis).toBeGreaterThan(at);
  }),
);

it.effect("keeps for a thread that is put away how others are now, and not all that they went through", () =>
  Effect.gen(function* () {
    const { server, one, two, inside, place, wanted, says, settle, untold } = yield* desk;
    const three = yield* inside;
    yield* server.subscribe(one.id, wanted(own("thread.ended", { project: placeOf(place.id), inside: true })));
    yield* settle(one);
    for (const [thread, text] of [
      [two, "The tide is out"],
      [three, "All lamps are lit"],
      [two, "And in again"],
    ] as const) {
      yield* says(thread, saying(text));
      yield* server.ended(thread, false);
    }
    expect(dataOf(yield* untold(one.id))).toMatchObject([
      { thread: linkTo(three), text: "All lamps are lit" },
      { thread: linkTo(two), text: "And in again" },
    ]);
  }),
);

it.effect("keeps the last ones of very many for a thread that is put away, and says that there were more", () =>
  Effect.gen(function* () {
    const { server, one, inside, place, wanted, says, settle, untold } = yield* desk;
    yield* server.subscribe(one.id, wanted(own("thread.ended", { project: placeOf(place.id), inside: true })));
    yield* settle(one);
    for (let count = 1; count <= 23; count += 1) {
      const other = yield* inside;
      yield* says(other, saying(`${count}`));
      yield* server.ended(other, false);
    }
    const told = dataOf(yield* untold(one.id));
    expect(told).toHaveLength(21);
    expect(told.filter((said) => said === "Gap")).toHaveLength(1);
    expect(told.flatMap((said) => (said === "Gap" ? [] : [said.text])).at(0)).toBe("4");
  }),
);
