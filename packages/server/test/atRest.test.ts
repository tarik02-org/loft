import { TokenId } from "@loft/domain/Auth";
import { CallId } from "@loft/domain/CallId";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import type { NewMessage } from "../src/threads/Threads.ts";
import { makeThreadsHere } from "./support/kits/threadsHere.ts";

// How a thread comes to rest, goes on and opens again. What its agent is told then is in `goOn.test.ts`.

/** One whose agent works on what a person wrote. */
const atWork = Effect.gen(function* () {
  const here = yield* makeThreadsHere;
  const projectId = yield* here.project;
  const id = yield* here.thread({ projectId });
  const server = yield* here.server;
  yield* server.threads.enqueue(id, { source: "user", text: "work" });
  yield* server.takes(id);
  /** Has a message wait for the next one of the person, as a stop does. */
  const hold = Effect.fnUntraced(function* (text: string, key?: string) {
    yield* server.threads.enqueue(id, { source: "user", text, ...(key === undefined ? {} : { key }) });
    yield* server.inbox.hold(id);
    yield* server.threads.rest(id, "idle");
  });
  return { ...server, here, projectId, id, hold };
});

it.effect("is not at rest while a message waits, or once its agent has begun again", () =>
  Effect.gen(function* () {
    const { threads, takes, id } = yield* atWork;
    yield* threads.enqueue(id, { source: "user", text: "one more" });
    expect(yield* threads.rest(id, "idle")).toBe(false);
    yield* takes(id);
    expect(yield* threads.rest(id, "idle", () => true)).toBe(false);
    expect((yield* threads.get(id)).state).toBe("running");
    expect(yield* threads.rest(id, "idle")).toBe(true);
    expect(yield* threads.get(id)).toMatchObject({ state: "idle", unread: true });
  }),
);

it.effect("goes on with what waited, and is at work at once, with nothing else to tell its agent", () =>
  Effect.gen(function* () {
    const { threads, takes, id, hold } = yield* atWork;
    yield* hold("wait for me");
    expect(yield* threads.get(id)).toMatchObject({ state: "idle", held: 1 });
    yield* threads.goOn(id);
    const after = yield* threads.get(id);
    expect(after.state).toBe("running");
    expect(after.held).toBeUndefined();
    expect(yield* takes(id)).toEqual(["wait for me"]);
  }),
);

it.effect("does nothing to what came since where it is asked to go on once more, as its answer was lost", () =>
  Effect.gen(function* () {
    const { threads, takes, rests, id, hold } = yield* atWork;
    yield* hold("wait for me");
    yield* threads.goOn(id, "asked");
    yield* takes(id);
    yield* rests(id);
    yield* hold("not yet");
    yield* threads.goOn(id, "asked");
    expect(yield* threads.get(id)).toMatchObject({ state: "idle", held: 1 });
  }),
);

it.effect("tells its agent how its last turn ended, and has nothing to go on with after one that is done", () =>
  Effect.gen(function* () {
    const { threads, takes, rests, pending, id } = yield* atWork;
    for (const how of ["stopped", "failed"] as const) {
      yield* rests(id, how);
      yield* threads.goOn(id);
      expect((yield* pending(id)).map(({ message }) => message)).toMatchObject([{ _tag: "Restart", after: how }]);
      yield* takes(id);
    }
    yield* rests(id);
    expect(yield* Effect.flip(threads.goOn(id))).toMatchObject({ _tag: "Rejected", reason: { _tag: "Invalid" } });
  }),
);

it.effect("does not go on with a model that is turned off", () =>
  Effect.gen(function* () {
    const { threads, here, projectId, rests, id } = yield* atWork;
    yield* rests(id, "stopped");
    yield* here.say(projectId, { providers: { demo: false } });
    expect(yield* Effect.flip(threads.goOn(id))).toMatchObject({ _tag: "Rejected", reason: { _tag: "TurnedOff" } });
    expect(yield* here.store.workOf(id)).toMatchObject({ isUnfinished: false });
  }),
);

it.effect("goes on with the work of the person, and leaves what a program wrote meanwhile to a turn of its own", () =>
  Effect.gen(function* () {
    const { threads, inbox, pending, here, projectId, takes, rests, wakeNow, id } = yield* atWork;
    const access = { id: TokenId.make("a-token"), name: "Watchtower" };
    // One turn a minute, and that is had: what the program writes next has to wait.
    yield* here.say(projectId, { eventWakesPerMinute: 1 });
    yield* rests(id);
    yield* threads.tell(id, { by: { access }, text: "The tide is low" });
    yield* wakeNow(id);
    yield* takes(id);
    yield* rests(id);
    yield* threads.enqueue(id, { source: "user", text: "work" });
    yield* takes(id);
    yield* threads.tell(id, { by: { access }, text: "The tide turns at noon" });
    yield* rests(id, "stopped");

    yield* threads.goOn(id);
    const waiting = yield* pending(id);
    expect(waiting.map(({ message, isThrottled }) => [message, isThrottled])).toMatchObject([
      [{ from: "outside", text: "The tide turns at noon" }, true],
      [{ _tag: "Restart", after: "stopped" }, false],
    ]);
    yield* inbox.setDelivered(waiting.at(-1)?.id ?? "");
    yield* rests(id);
    yield* wakeNow(id);
    expect(yield* takes(id)).toEqual(["The tide turns at noon"]);
  }),
);

it.effect("shows a person what waits, and lets them take back what the agent was stopped before", () =>
  Effect.gen(function* () {
    const { threads, inbox, id, hold } = yield* atWork;
    const told = Effect.map(threads.waiting(id), (found) =>
      found.map(({ content, isHeld }) => [content.text, content.sentAs, isHeld]),
    );
    yield* threads.enqueue(id, { source: "user", text: "wait for me", key: "sent:one" });
    // It is on its way, and nobody can take it back.
    expect(yield* told).toEqual([["wait for me", "sent:one", undefined]]);
    const [onItsWay] = yield* threads.waiting(id);
    expect((yield* Effect.flip(threads.takeOut(id, onItsWay?.id ?? "")))._tag).toBe("Rejected");
    yield* hold("and for me", "sent:two");
    expect(yield* told).toEqual([
      ["wait for me", "sent:one", true],
      ["and for me", "sent:two", true],
    ]);
    const all = yield* threads.waiting(id);
    const [first, second] = all.map((one) => one.id);
    yield* threads.takeOut(id, first ?? "");
    expect((yield* threads.waiting(id)).map(({ content }) => content.text)).toEqual(["and for me"]);
    expect((yield* threads.get(id)).held).toBe(1);
    yield* inbox.setDelivered(second ?? "");
    const late = yield* Effect.forEach([first, second], (one) => Effect.flip(threads.takeOut(id, one ?? "")));
    expect(late.map(({ _tag }) => _tag)).toEqual(["NotFound", "Rejected"]);
  }),
);

it.effect(
  "opens for a message, an event, an automation and a report, and not for what Loft tells after a restart",
  () =>
    Effect.gen(function* () {
      const { threads, id } = yield* atWork;
      const isClosed = (one: ThreadId) => Effect.map(threads.get(one), ({ closedAt }) => closedAt !== null);
      const messages: ReadonlyArray<NewMessage> = [
        { source: "user", text: "hello" },
        { source: "event", happenings: [], ceiling: null },
        { source: "automation", text: "again", ceiling: null },
        { source: "subagent", report: { threadId: id, title: "helper", state: "done", text: "it is" } },
        { source: "restart", restart: { calls: [], said: [] } },
      ];
      const seen = yield* Effect.forEach(messages, (message) =>
        Effect.gen(function* () {
          yield* threads.update(id, { settled: true });
          yield* threads.enqueue(id, message);
          return [message.source, !(yield* isClosed(id))];
        }),
      );
      expect(Object.fromEntries(seen)).toEqual({
        user: true,
        event: true,
        automation: true,
        subagent: true,
        restart: false,
      });
    }),
);

it.effect("leaves all as it was where a woken agent has nothing to tell, and brings it back once it has", () =>
  Effect.gen(function* () {
    const { threads, here, projectId, takes, says, rests, id } = yield* atWork;
    yield* rests(id);
    yield* threads.update(id, { unread: false, settled: true });
    yield* here.settle(projectId);
    const shown = Effect.map(threads.get(id), ({ state, unread, closedAt, updatedAt }) => ({
      state,
      unread,
      closedAt,
      updatedAt,
      isSettled: here.isSettled(projectId),
    }));
    const before = yield* shown;
    const wakes = Effect.fnUntraced(function* (said: string) {
      yield* TestClock.adjust("1 minute");
      yield* threads.enqueue(id, { source: "event", happenings: [], ceiling: null, begins: true });
      yield* takes(id);
      yield* says(id, said);
      yield* rests(id);
    });
    yield* wakes("<nothing />");
    expect(yield* shown).toEqual(before);
    yield* wakes("The build is broken");
    expect(yield* shown).toEqual({ state: "idle", unread: true, closedAt: null, updatedAt: 120_000, isSettled: false });
  }),
);

const SILENT: NewMessage = {
  source: "call",
  outcome: { callId: CallId.make("a"), call: "call-1", name: "bash", state: "silent", text: "It printed nothing" },
};

it.effect("leaves all as it was where only a silent command woke the agent, and it has nothing to tell of that", () =>
  Effect.gen(function* () {
    const { threads, takes, says, rests, id } = yield* atWork;
    yield* rests(id);
    yield* threads.update(id, { unread: false, settled: true });
    const shown = Effect.map(threads.get(id), ({ state, unread, closedAt, updatedAt }) => ({
      state,
      unread,
      isClosed: closedAt !== null,
      updatedAt,
    }));
    const before = yield* shown;
    const wakes = Effect.fnUntraced(function* (said: string) {
      yield* TestClock.adjust("1 minute");
      yield* threads.enqueue(id, SILENT);
      yield* takes(id);
      yield* says(id, said);
      yield* rests(id);
    });
    yield* wakes("<nothing />");
    expect(yield* shown).toEqual(before);
    yield* wakes("It waits for a password");
    expect(yield* shown).toEqual({ state: "idle", unread: true, isClosed: false, updatedAt: 120_000 });
  }),
);

it.effect("tells the person of work that is done, also where a command was silent meanwhile", () =>
  Effect.gen(function* () {
    const { threads, takes, says, rests, id } = yield* atWork;
    yield* says(id, "It is done");
    yield* threads.enqueue(id, SILENT);
    expect(yield* rests(id)).toBe(false);
    yield* takes(id);
    yield* says(id, "<nothing />");
    yield* rests(id);
    expect(yield* threads.get(id)).toMatchObject({ state: "idle", unread: true });
  }),
);
