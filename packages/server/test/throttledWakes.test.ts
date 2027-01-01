// @module-tag database
import { CallId } from "@loft/domain/CallId";
import type { Settings } from "@loft/domain/Settings";
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { makeHolds } from "../src/agent/holds.ts";
import { pending, ThreadInbox } from "../src/history/ThreadInbox.ts";
import { Ceilings } from "../src/threads/Ceilings.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { makeAheadClock } from "./support/aheadClock.ts";
import { environment, say, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart, startAnother } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { call, linesIn, make, resultOf, untilMade } from "./support/plain.ts";
import { itemsOf, linkTo, projectIn } from "./support/threads.ts";

const { clock, put } = await forFile(makeAheadClock);
const options = { clock, eventQuiet: 0 };

/** The server looks again, as it would by itself once that time has come. */
const lookAgain = Effect.flatMap(ThreadEvents, ({ publish }) => publish({ _tag: "Wakes" }));
const pass = (milliseconds: number) =>
  Effect.andThen(
    Effect.sync(() => {
      put(milliseconds);
    }),
    lookAgain,
  );

/** What it has after its first message and the answer to that. */
const after = (items: ReadonlyArray<Thread.Item>) => items.slice(2).map(({ content }) => content._tag);
const told = (items: ReadonlyArray<Thread.Item>) =>
  items.flatMap(({ content }) => (content._tag === "User" && content.by !== undefined ? [content.text] : []));
const looked = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const { state, wakesAt } = yield* (yield* Threads).get(id);
  return { state, wakesAt, items: yield* itemsOf(id) };
});
const until = (id: Thread.ThreadId, what: string, isSo: (now: Effect.Success<ReturnType<typeof looked>>) => boolean) =>
  looked(id).pipe(waitUntil(`thread ${id} ${what}`, isSo));
const toldAll = (id: Thread.ThreadId, count: number) =>
  until(
    id,
    `at rest with ${count} messages of agents`,
    (now) => now.state !== "running" && told(now.items).length >= count,
  );
const heldBack = (id: Thread.ThreadId) => until(id, "held back", ({ wakesAt }) => wakesAt !== undefined);

/** By the hour too, or what waits would come all the same a minute later. */
const ONCE: Settings = { eventWakesPerMinute: 1, eventWakesPerHour: 1 };

/** Two threads, of which the settings let others wake each so often. */
const neighbours = Effect.fnUntraced(function* (settings: Settings) {
  const { id: zoneId } = yield* zone;
  const env = yield* environment(zoneId);
  const place = yield* projectIn(zoneId, { name: "few", settings });
  return { env, one: yield* thread([env], place.id), two: yield* thread([env], place.id) };
});
const tell = ({ id }: Pick<Thread.Thread, "id">, message: string, wait = false) =>
  call("tell_thread", { thread: linkTo(id), message, wait });

layer(LoftThatStops(options), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("tells what comes too often together, in one turn, also after a restart, and refuses nothing", () =>
    Effect.gen(function* () {
      const { id, results, before } = yield* onServer(
        Effect.gen(function* () {
          const { one, two } = yield* neighbours({ eventWakesPerMinute: 2 });
          yield* say(one.id, tell(two, "1"));
          yield* toldAll(two.id, 1);
          yield* say(one.id, tell(two, "2"));
          yield* toldAll(two.id, 2);
          const sent = [];
          for (const message of ["3", "4", "5"]) {
            sent.push(resultOf(yield* say(one.id, tell(two, message))));
          }
          return { id: two.id, results: sent, before: yield* heldBack(two.id) };
        }),
      );
      yield* restart(options);
      const seen = yield* onServer(
        Effect.gen(function* () {
          yield* lookAgain;
          const still = yield* heldBack(id);
          yield* pass(60_000);
          const all = yield* toldAll(id, 5);
          return { still, all };
        }),
      );
      expect(results.map((result) => [result?.isError, result?.text.startsWith("Sent")])).toEqual([
        [false, true],
        [false, true],
        [false, true],
      ]);
      expect(told(before.items)).toEqual(["1", "2"]);
      expect(before.state).toBe("idle");
      expect(seen.still.wakesAt).toBe(before.wakesAt);
      expect(told(seen.all.items)).toEqual(["1", "2", "3", "4", "5"]);
      // One answer to all three.
      expect(after(seen.all.items)).toEqual([
        "User",
        "Assistant",
        "User",
        "Assistant",
        "User",
        "User",
        "User",
        "Assistant",
      ]);
      expect(seen.all.wakesAt).toBeUndefined();
    }),
  );

  it.effect("keeps a lower agent's request for its own turn without lowering a running one", () =>
    onServer(
      Effect.gen(function* () {
        const { env, one, two } = yield* neighbours(ONCE);
        const threads = yield* Threads;
        const ceilings = yield* Ceilings;
        const levels = Effect.map(ceilings.levels({ threadId: two.id }), (all) => all.map(({ name }) => name));
        yield* threads.update(two.id, { level: "full" }, "person");
        yield* start(two.id, `$ echo > ${env.cwd}/log; ${untilMade(`${env.cwd}/go`)}`);
        yield* linesIn(`${env.cwd}/log`, 1);
        const to = { thread: linkTo(two.id), force: true, wait: false };
        yield* say(one.id, call("tell_thread", { ...to, message: "note", wake: false }));
        const sent = resultOf(yield* say(one.id, call("tell_thread", { ...to, message: "later" })));

        const peer = yield* thread([env], one.projectId);
        yield* threads.update(peer.id, { level: "full" });
        yield* say(peer.id, tell(two, "now"));
        yield* pending(yield* ThreadInbox, two.id).pipe(
          waitUntil("the peer to be heard", (waiting) =>
            waiting.every(({ message: m }) => m._tag !== "User" || m.text !== "now"),
          ),
        );
        const held = yield* levels;
        const startedBy = { threadId: peer.id, callId: CallId.make("start"), isAwaited: true };
        const holds = yield* (yield* makeHolds)({ ...two, startedBy }, { isStopped: false });
        yield* make(`${env.cwd}/go`);
        const done = yield* toldAll(two.id, 3);

        expect(holds({ at: 0 }).map(({ _tag }) => _tag)).not.toContain("Messages");
        expect(held).toEqual(["Full access"]);
        expect(sent?.text).toContain("a turn of its own");
        expect(told(done.items)).toEqual(["now", "note", "later"]);
        expect(yield* levels).toEqual(["Full access", "Standard"]);
      }),
    ),
  );

  it.effect("gives a turn that goes on what comes meanwhile, which counts as no wake", () =>
    onServer(
      Effect.gen(function* () {
        const { env, one, two } = yield* neighbours(ONCE);
        yield* start(two.id, `$ echo > ${env.cwd}/log; ${untilMade(`${env.cwd}/go`)}`);
        yield* linesIn(`${env.cwd}/log`, 1);
        for (const input of [
          tell(two, "during"),
          call("tell_thread", { thread: linkTo(two.id), message: "note", wake: false }),
        ]) {
          const sent = resultOf(yield* say(one.id, input));
          expect(sent?.isError).toBe(false);
          yield* pending(yield* ThreadInbox, two.id).pipe(
            waitUntil("the agent to have the message before the call ends", (waiting) => waiting.length === 0),
          );
        }
        yield* make(`${env.cwd}/go`);
        yield* toldAll(two.id, 2);
        yield* say(one.id, call("tell_thread", { thread: linkTo(two.id), message: "after", wake: true, wait: false }));
        const seen = yield* toldAll(two.id, 3);
        expect(told(seen.items)).toEqual(["during", "note", "after"]);
        expect(seen.wakesAt).toBeUndefined();
      }),
    ),
  );

  it.effect("holds no person back, whose message takes along what waits", () =>
    onServer(
      Effect.gen(function* () {
        const { one, two } = yield* neighbours(ONCE);
        yield* say(one.id, tell(two, "first"));
        yield* toldAll(two.id, 1);
        yield* say(one.id, tell(two, "second"));
        yield* heldBack(two.id);
        yield* say(two.id, "I am here");
        const seen = yield* toldAll(two.id, 2);
        expect(told(seen.items)).toEqual(["first", "second"]);
        expect(seen.wakesAt).toBeUndefined();
      }),
    ),
  );

  it.effect("is woken once by two servers that look at the same moment", () =>
    Effect.gen(function* () {
      const id = yield* onServer(
        Effect.gen(function* () {
          const { one, two } = yield* neighbours({ eventWakesPerMinute: 1 });
          yield* say(one.id, tell(two, "first"));
          yield* toldAll(two.id, 1);
          yield* say(one.id, tell(two, "second"));
          yield* heldBack(two.id);
          return two.id;
        }),
      );
      // Neither has the thread from before.
      yield* restart(options);
      const another = yield* startAnother(options);
      yield* another.run(lookAgain);
      put(60_000);
      yield* Effect.all([onServer(lookAgain), another.run(lookAgain)], { concurrency: "unbounded" });
      const seen = yield* onServer(toldAll(id, 2));
      expect(told(seen.items)).toEqual(["first", "second"]);
      expect(after(seen.items)).toEqual(["User", "Assistant", "User", "Assistant"]);
      yield* another.stop;
    }),
  );
});
