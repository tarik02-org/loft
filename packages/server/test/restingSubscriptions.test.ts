import { passing, waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { makeEventsHere, titles } from "./support/kits/eventsHere.ts";

// What becomes of a subscription to an MCP server while its thread or its project is settled. By webhook it is in
// `subscriptionHooks.test.ts`, and what Loft tells of itself in `subscriptionsToLoft.test.ts`.

const desk = Effect.gen(function* () {
  const here = yield* makeEventsHere();
  const server = yield* here.start;
  const listener = Effect.gen(function* () {
    const thread = yield* here.thread();
    return { ...thread, made: yield* server.subscribe(thread.id, here.wanted()) };
  });
  return {
    ...here,
    server,
    listener,
    /** Until nobody or somebody is connected to the tracker. */
    connected: (count: number) =>
      Effect.sync(here.servers.open).pipe(
        passing("100 millis"),
        waitUntil(`${count} connections`, (open) => open === count),
      ),
  };
});

it.effect("keeps no connection for a thread that is put away, and goes on by itself once that is back", () =>
  Effect.gen(function* () {
    const { server, listener, settle, connected, tracker, heard, untold, inState } = yield* desk;
    const thread = yield* listener;
    tracker.open("before");
    yield* heard(thread, 1);
    yield* settle(thread);
    yield* connected(0);
    tracker.open("meanwhile");
    expect(yield* inState(server, thread.made, "Active")).toMatchObject({ events: 1, problem: null });
    expect(titles(yield* untold(thread.id))).toEqual(["before"]);
    yield* settle(thread, false);
    yield* connected(1);
    yield* heard(thread, 2);
    tracker.open("after");
    expect(titles(yield* heard(thread, 3))).toEqual(["before", "meanwhile", "after"]);
  }),
);

it.effect("tells a thread that is back nothing where nothing has happened, or once that nobody can know", () =>
  Effect.gen(function* () {
    const { server, thread, wanted, settle, connected, tracker, heard, untold } = yield* desk;
    const [known, unknown] = [yield* thread(), yield* thread()];
    yield* server.subscribe(known.id, wanted());
    // Its server does not keep these.
    yield* server.subscribe(unknown.id, wanted({ event: "ping" }));
    yield* Effect.forEach([known, unknown], (one) => settle(one));
    yield* connected(0);
    yield* tracker.ping({ title: "one" });
    yield* tracker.ping({ title: "two" });
    yield* Effect.forEach([known, unknown], (one) => settle(one, false));
    expect(titles(yield* heard(unknown, 1))).toEqual(["Gap"]);
    expect(yield* untold(known.id)).toEqual([]);
  }),
);

it.effect("tells a thread that is back the last ones of very many, and that there were more", () =>
  Effect.gen(function* () {
    const { listener, settle, connected, tracker, heard } = yield* desk;
    const thread = yield* listener;
    tracker.open("before");
    yield* heard(thread, 1);
    yield* settle(thread);
    yield* connected(0);
    for (let count = 1; count <= 30; count += 1) {
      tracker.open(`${count}`);
    }
    yield* settle(thread, false);
    const told = titles(
      yield* heard(thread, 1).pipe(
        passing("100 millis"),
        waitUntil("the last one", (all) => titles(all).includes("30")),
      ),
    );
    expect(told.filter((one) => one !== "Gap")).toEqual(Array.from({ length: 20 }, (_, index) => `${index + 11}`));
    expect(told.filter((one) => one === "Gap")).toHaveLength(1);
  }),
);

it.effect("goes on listening for another thread that is not put away", () =>
  Effect.gen(function* () {
    const { listener, settle, connected, tracker, heard, untold } = yield* desk;
    const [away, here] = [yield* listener, yield* listener];
    yield* settle(away);
    tracker.open("one");
    expect(titles(yield* heard(here, 1))).toEqual(["one"]);
    yield* connected(1);
    expect(yield* untold(away.id)).toEqual([]);
  }),
);

it.effect("says to a thread that is back that its server has the event no more, and that its time ran out", () =>
  Effect.gen(function* () {
    const { server, thread, wanted, settle, connected, tracker, inState, untold } = yield* desk;
    const at = (yield* Clock.currentTimeMillis) + 60_000;
    const [late, gone] = [yield* thread(), yield* thread()];
    const ending = yield* server.subscribe(late.id, wanted({ until: { events: null, at } }));
    const refused = yield* server.subscribe(gone.id, wanted());
    yield* Effect.forEach([late, gone], (one) => settle(one));
    yield* connected(0);
    tracker.withdraw();
    expect(yield* inState(server, ending, "Ended")).toMatchObject({ state: { reason: "time" } });
    yield* settle(gone, false);
    expect(yield* inState(server, refused, "Ended")).toMatchObject({ state: { reason: "refused" } });
    expect((yield* untold(late.id)).map((one) => (one._tag === "Ended" ? one.reason : one._tag))).toEqual([
      expect.stringContaining("Its time ran out"),
    ]);
    expect(titles(yield* untold(gone.id))).toEqual(["Ended"]);
  }),
);
