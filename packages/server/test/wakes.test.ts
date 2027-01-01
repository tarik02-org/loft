import { TokenId } from "@loft/domain/Auth";
import type { Settings } from "@loft/domain/Settings";
import { SubscriptionId } from "@loft/domain/Subscription";
import type { ThreadId } from "@loft/domain/Thread";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { makeThreadsHere } from "./support/kits/threadsHere.ts";

// When threads are woken for what no person wrote. What a message goes through from one agent to another one, and that of
// two servers only one wakes a thread, is in `throttledWakes.test.ts`.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const often = (eventWakesPerMinute: number, eventWakesPerHour = 100): Settings => ({
  eventWakesPerMinute,
  eventWakesPerHour,
});

type Here = Effect.Success<typeof makeThreadsHere>;
type Server = Effect.Success<Here["server"]>;

const started = ({ threads }: Server, id: ThreadId) =>
  threads.get(id).pipe(waitUntil(`thread ${id} at work`, ({ state }) => state === "running"));
/** What wakes it may not sleep yet when the clock moves, and would sleep on from there: so it moves before each look. */
const startedAfter = ({ threads }: Server, id: ThreadId, time: Duration.Input) =>
  threads.get(id).pipe(
    passing(time),
    waitUntil(`thread ${id} at work in time`, ({ state }) => state === "running"),
  );
/** A whole turn of a thread that something has woken. Answers with what its agent was told. */
const turn = Effect.fnUntraced(function* (server: Server, id: ThreadId) {
  yield* started(server, id);
  const told = yield* server.takes(id);
  yield* server.says(id, "Yes.");
  yield* server.rests(id);
  return told;
});
const heldBack = ({ threads }: Server, id: ThreadId, count: number) =>
  threads
    .get(id)
    .pipe(
      waitUntil(`thread ${id} held back with ${count}`, (now) => now.wakesAt !== undefined && now.wakesCount === count),
    );

/** Two threads, of which the settings let others wake each so often. */
const neighbours = Effect.fnUntraced(function* (settings: Settings) {
  const here = yield* makeThreadsHere;
  const projectId = yield* here.project;
  yield* here.say(projectId, settings);
  const [one, two] = [yield* here.thread({ projectId }), yield* here.thread({ projectId })];
  return { here, projectId, server: yield* here.server, one, two };
});

it.effect("tells what comes too often together, in one turn, also after a restart", () =>
  Effect.gen(function* () {
    const { here, server, one, two } = yield* neighbours(often(2));
    for (const text of ["1", "2"]) {
      yield* server.tell(one, two, text);
      expect(yield* turn(server, two)).toEqual([text]);
    }
    for (const text of ["3", "4", "5"]) {
      yield* server.tell(one, two, text);
    }
    expect(yield* heldBack(server, two, 3)).toMatchObject({ state: "idle", wakesAt: MINUTE });
    yield* server.end;

    const next = yield* here.server;
    yield* startedAfter(next, two, "61 seconds");
    expect(yield* turn(next, two)).toEqual(["3", "4", "5"]);
    expect((yield* next.threads.get(two)).wakesAt).toBeUndefined();
  }),
);

it.effect("wakes no thread more often than the hour allows, however slowly it comes", () =>
  Effect.gen(function* () {
    const { server, one, two } = yield* neighbours(often(2, 3));
    for (const text of ["1", "2", "3"]) {
      yield* server.tell(one, two, text);
      yield* turn(server, two);
      yield* TestClock.adjust("5 minutes");
    }
    yield* server.tell(one, two, "4");
    expect((yield* heldBack(server, two, 1)).wakesAt).toBe(HOUR);
    yield* startedAfter(server, two, "46 minutes");
    expect(yield* turn(server, two)).toEqual(["4"]);
  }),
);

it.effect("gives a turn that goes on what comes meanwhile, which counts as no wake", () =>
  Effect.gen(function* () {
    const { here, server, one, two } = yield* neighbours(often(1));
    yield* server.threads.enqueue(two, { source: "user", text: "work" });
    yield* server.takes(two);
    yield* server.tell(one, two, "during");
    const happening = { _tag: "Emitted", call: "a script", at: "now", text: "a result" } as const;
    const key = { key: "one", same: "one", subscriptionId: null, isTold: false, ceiling: null };
    yield* here.happenings.add({ ...key, threadId: two, happening });
    yield* server.lookAgain;
    yield* server.pending(two).pipe(waitUntil("both to be told", (all) => all.length === 2));
    expect(yield* server.takes(two)).toEqual(["during", "Wake"]);
    yield* server.rests(two);
    yield* server.tell(one, two, "after");
    expect(yield* turn(server, two)).toEqual(["after"]);
  }),
);

it.effect("holds no person back, whose message takes along what waits", () =>
  Effect.gen(function* () {
    const { server, one, two } = yield* neighbours(often(1));
    yield* server.tell(one, two, "first");
    yield* turn(server, two);
    yield* server.tell(one, two, "second");
    yield* heldBack(server, two, 1);
    yield* server.threads.enqueue(two, { source: "user", text: "I am here" });
    expect(yield* turn(server, two)).toEqual(["second", "I am here"]);
    expect((yield* server.threads.get(two)).wakesAt).toBeUndefined();
  }),
);

it.effect("throttles answers of other threads as what they write, and not those of subagents", () =>
  Effect.gen(function* () {
    const { server, one, two } = yield* neighbours(often(1));
    const answer = (text: string) => ({ threadId: two, title: "Pilot", state: "done" as const, text });
    yield* server.tell(two, one, "first");
    yield* turn(server, one);
    for (const text of ["it is high", "again"]) {
      yield* server.threads.report(one, "a message", { ...answer(text), isThread: true });
    }
    yield* server.lookAgain;
    yield* heldBack(server, one, 1);
    yield* server.threads.report(one, "a task", answer("done"));
    // It begins a turn, which takes the other along.
    expect((yield* server.threads.get(one)).state).toBe("running");
    expect(yield* turn(server, one)).toEqual(["it is high", "done"]);
  }),
);

it.effect("wakes the others though the settings of one cannot be read, and forgets the time of what is dropped", () =>
  Effect.gen(function* () {
    const { here, projectId, server, one: from, two: broken } = yield* neighbours(often(1));
    const [dropped, other] = [yield* here.thread({ projectId }), yield* here.thread({ projectId })];
    for (const id of [broken, dropped, other]) {
      yield* server.tell(from, id, "first");
      yield* turn(server, id);
    }
    const subscriptionId = SubscriptionId.make("a-subscription");
    yield* here.happenings.add({
      threadId: dropped,
      key: "one",
      same: "one",
      happening: { _tag: "Gap", server: "sea", event: "tide", notes: ["Look"] },
      subscriptionId,
      isTold: false,
      ceiling: null,
    });
    yield* server.tell(from, broken, "second");
    yield* server.tell(from, other, "second");
    yield* Effect.forEach([broken, dropped, other], (id) => heldBack(server, id, 1));

    yield* here.happenings.drop(subscriptionId);
    yield* here.breakSettings(broken);
    yield* server.lookAgain;
    yield* server.threads
      .get(dropped)
      .pipe(waitUntil("nothing to wait for any more", ({ wakesAt }) => wakesAt === undefined));
    yield* startedAfter(server, other, "61 seconds");
    expect(yield* turn(server, other)).toEqual(["second"]);
    expect((yield* server.threads.get(broken)).state).toBe("idle");
  }),
);

it.effect("wakes a thread at once where a person wants that, with all that waits, and for nothing not at all", () =>
  Effect.gen(function* () {
    const { server, one, two } = yield* neighbours(often(1));
    yield* server.tell(one, two, "a");
    yield* turn(server, two);
    yield* server.tell(one, two, "b");
    yield* server.tell(one, two, "c");
    yield* heldBack(server, two, 2);
    yield* server.wakeNow(two);
    expect(yield* turn(server, two)).toEqual(["b", "c"]);
    yield* server.wakeNow(two);
    expect((yield* server.threads.get(two)).state).toBe("idle");
    // It counts as any other.
    yield* server.tell(one, two, "d");
    yield* heldBack(server, two, 1);
  }),
);

it.effect("lets more wake a thread for as long as it says so itself, and no longer once that is taken back", () =>
  Effect.gen(function* () {
    const { server, one, two } = yield* neighbours(often(1));
    const say10 = Effect.andThen(
      server.threads.update(two, { settings: { settings: often(10), lasts: HOUR } }),
      server.lookAgain,
    );
    const heard = Effect.fnUntraced(function* (text: string) {
      yield* server.tell(one, two, text);
      expect(yield* turn(server, two)).toEqual([text]);
    });
    yield* heard("a");
    yield* server.tell(one, two, "b");
    yield* heldBack(server, two, 1);
    yield* say10;
    expect(yield* turn(server, two)).toEqual(["b"]);
    yield* heard("c");
    yield* TestClock.adjust("1 hour");
    yield* heard("d");
    yield* server.tell(one, two, "e");
    yield* heldBack(server, two, 1);

    yield* say10;
    expect(yield* turn(server, two)).toEqual(["e"]);
    yield* server.threads.update(two, { settings: null });
    yield* server.tell(one, two, "f");
    yield* heldBack(server, two, 1);
  }),
);

it.effect("keeps a temporary mute and a raised wake limit until the same time, whichever came first", () =>
  Effect.gen(function* () {
    const { server, one, two } = yield* neighbours(often(1));
    const { update } = server.threads;
    const mute = { settings: { settings: { isQuiet: true }, lasts: HOUR } };
    const raise = { settings: { settings: often(10), lasts: HOUR } };

    yield* update(one, mute);
    yield* update(two, raise);
    yield* TestClock.adjust("10 minutes");
    const both = { settings: { ...often(10), isQuiet: true }, until: HOUR };
    expect((yield* update(one, raise)).settings).toEqual(both);
    expect((yield* update(two, mute)).settings).toEqual(both);

    const unmuted = yield* update(one, { isQuiet: false });
    expect(unmuted.settings).toEqual({ settings: often(10), until: HOUR });
    const restored = yield* update(two, { settings: null });
    expect(restored.settings).toEqual({ settings: { isQuiet: true }, until: HOUR });
    yield* TestClock.adjust("50 minutes");
    expect((yield* update(two, raise)).settings).toEqual({ settings: often(10), until: 2 * HOUR });
    expect((yield* update(one, mute)).settings).toEqual({ settings: { isQuiet: true }, until: 2 * HOUR });
    expect((yield* update(one, { isQuiet: false })).settings).toBeUndefined();
  }),
);

it.effect("tells what a program outside has a hand in apart from the rest, in a turn after it", () =>
  Effect.gen(function* () {
    const { here, projectId, server, one, two } = yield* neighbours(often(1));
    const theirs = yield* here.thread({ projectId });
    yield* here.isWrittenTo(theirs, { id: TokenId.make("a-token"), name: "Watchtower" });
    yield* server.tell(one, two, "first");
    yield* turn(server, two);
    for (const [from, text] of [
      [one, "own"],
      [theirs, "theirs"],
      [one, "own too"],
    ] as const) {
      yield* server.tell(from, two, text);
    }
    yield* heldBack(server, two, 3);
    yield* startedAfter(server, two, "61 seconds");
    const waiting = yield* server.pending(two);
    expect(waiting.map(({ message, isThrottled }) => [message, isThrottled])).toMatchObject([
      [{ text: "own" }, false],
      [{ text: "theirs" }, true],
    ]);
    const [first] = waiting;
    const along = yield* server.inbox.toldWith(first?.id ?? "");
    expect(along.map(({ message }) => message)).toMatchObject([{ text: "own too" }]);
  }),
);

it.effect("tells once what came by several subscriptions, with what each of them wanted", () =>
  Effect.gen(function* () {
    const { here, server, one } = yield* neighbours(often(10));
    const happening = {
      _tag: "Event",
      server: "tracker",
      event: "issue.opened",
      at: "now",
      cut: false,
      file: null,
    } as const;
    const add = (key: string, same: string, note: string) =>
      here.happenings.add({
        threadId: one,
        key,
        same,
        happening: { ...happening, notes: [note], data: same },
        subscriptionId: SubscriptionId.make(key),
        isTold: false,
        ceiling: null,
      });
    yield* add("one", "both", "Read it");
    yield* add("two", "both", "Fix it");
    yield* add("three", "alone", "Read it");
    yield* server.lookAgain;
    yield* turn(server, one);
    const wakes = here.itemsOf(one).flatMap(({ content }) => (content._tag === "Wake" ? [content.happenings] : []));
    expect(wakes).toMatchObject([
      [
        { data: "both", notes: ["Read it", "Fix it"] },
        { data: "alone", notes: ["Read it"] },
      ],
    ]);
  }),
);
