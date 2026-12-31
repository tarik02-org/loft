// @module-tag database
import type { Settings } from "@loft/domain/Settings";
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { makeAheadClock } from "./support/aheadClock.ts";
import { environment, say, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { call } from "./support/plain.ts";
import { linkTo, projectIn } from "./support/threads.ts";

const HOUR = 3_600_000;
const { clock, put } = await forFile(makeAheadClock);
const options = { clock, eventQuiet: 0 };

/** The server looks again, as it would by itself once that time has come. */
const lookAgain = Effect.flatMap(ThreadEvents, ({ publish }) => publish({ _tag: "Wakes" }));

/** By the hour too, so that nothing comes just because a test took a minute. */
const often = (count: number): Settings => ({ eventWakesPerMinute: count, eventWakesPerHour: count });

/** Two threads that others wake only once, and what the first one writes to the second. */
const neighbours = Effect.fnUntraced(function* (settings: Settings = often(1)) {
  const { id: zoneId } = yield* zone;
  const env = yield* environment(zoneId);
  const place = yield* projectIn(zoneId, { name: "few", settings });
  return { one: (yield* thread([env], place.id)).id, two: (yield* thread([env], place.id)).id };
});
const tell = (from: Thread.ThreadId, to: Thread.ThreadId, message: string) =>
  say(from, call("tell_thread", { thread: linkTo(to), message, wait: false }));

const looked = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const threads = yield* Threads;
  const { state, wakesAt, wakesCount } = yield* threads.get(id);
  const messages = (yield* threads.itemsAfter(id, 0)).flatMap(({ content }) =>
    content._tag === "User" && content.by !== undefined ? [content.text] : [],
  );
  return { state, wakesAt, wakesCount, messages };
});
const toldAll = (id: Thread.ThreadId, count: number) =>
  looked(id).pipe(
    waitUntil(
      `thread ${id} at rest with ${count} messages of agents`,
      ({ state, messages }) => state !== "running" && messages.length >= count,
    ),
  );
const heldBack = (id: Thread.ThreadId, count: number) =>
  looked(id).pipe(
    waitUntil(`thread ${id} held back with ${count}`, (now) => now.wakesAt !== undefined && now.wakesCount === count),
  );
/** For an hour of the server's clock, which a test may have put forward. */
const let10 = (id: Thread.ThreadId) =>
  Effect.flatMap(Threads, ({ update }) => update(id, { settings: { settings: often(10), lasts: HOUR } })).pipe(
    Effect.provideService(Clock.Clock, clock),
  );
/** As the app does, with the look at what waits. */
const say10 = (id: Thread.ThreadId) => Effect.andThen(let10(id), lookAgain);

layer(LoftThatStops(options), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("lets more wake a thread for as long as it says so itself, also over a restart, and then as before", () =>
    Effect.gen(function* () {
      const { one, two, raised } = yield* onServer(
        Effect.gen(function* () {
          const ids = yield* neighbours();
          yield* tell(ids.one, ids.two, "a");
          yield* toldAll(ids.two, 1);
          yield* tell(ids.one, ids.two, "b");
          yield* heldBack(ids.two, 1);
          yield* say10(ids.two);
          return { ...ids, raised: yield* toldAll(ids.two, 2) };
        }),
      );
      yield* restart(options);
      const kept = yield* onServer(Effect.andThen(tell(one, two, "c"), toldAll(two, 3)));
      put(HOUR);
      const over = yield* onServer(
        Effect.gen(function* () {
          yield* tell(one, two, "d");
          yield* toldAll(two, 4);
          yield* tell(one, two, "e");
          return yield* heldBack(two, 1);
        }),
      );
      expect(raised.messages).toEqual(["a", "b"]);
      expect(kept.messages).toEqual(["a", "b", "c"]);
      expect(over.messages).toEqual(["a", "b", "c", "d"]);
    }),
  );
});
