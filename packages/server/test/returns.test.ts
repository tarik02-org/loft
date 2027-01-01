// @module-tag database
import { Engines } from "@loft/plugin/server/Engines";
import { Returns } from "@loft/plugin/server/Returns";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import type { ThreadId } from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import { makeSimpleEngine, SUMS_UP_AT_WORK } from "@loft/engine/testing/SimpleEngine";
import { ModelId } from "@loft/domain/Model";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { pending, ThreadInbox } from "../src/history/ThreadInbox.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Usages } from "../src/usage/Usages.ts";
import { say, settled } from "./support/loft/acting.ts";
import { startWith } from "./support/kits/modelKit.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { itemsOf, lastPosition } from "./support/threads.ts";

const HOUR = 3_600_000;
const summing = Latch.makeUnsafe(true);
/** Whether a model is asked for a summary by now. */
const begun = Latch.makeUnsafe(false);
const plugin = ServerPlugin.make({
  id: "simple",
  name: "Simple",
  description: "",
  layer: Engines.addMade(
    Effect.sync(() =>
      makeSimpleEngine({
        id: "simple",
        store: new Map(),
        cache: HOUR,
        summing: Effect.andThen(begun.open, summing.await),
      }),
    ),
  ),
});
const returning = ServerPlugin.make({
  id: "returning",
  name: "Returning",
  description: "",
  layer: Returns.add(({ thread: { title } }) => Effect.succeed(!title.includes("never"))),
});

const kinds = Effect.fnUntraced(function* (id: ThreadId) {
  return (yield* itemsOf(id)).map(({ content }) => content._tag);
});
const send = Effect.fnUntraced(function* (id: ThreadId, text: string, more: { readonly sumUpFirst?: true } = {}) {
  yield* (yield* Threads).enqueue(id, { source: "user", text, ...more });
  yield* (yield* AgentRunner).wake(id);
});
/** Whether somebody who comes to the thread now sees that it is summed up. */
const isSeen = Effect.fnUntraced(function* (id: ThreadId) {
  const events = (yield* ThreadEvents).after(id, null);
  const live = yield* Stream.runHead(Stream.filter(events, (event) => event._tag === "Live"));
  return Option.isSome(live) && live.value.live.summingUpSince !== undefined;
});
const endOf = Effect.fnUntraced(function* (id: ThreadId) {
  return yield* lastPosition(id);
});

/** Of the engine here, whose provider keeps conversations. */
const SIMPLE = ModelId.make("simple/echo");

layer(LoftTest({ plugins: [plugin, returning] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect(
    "says from when on a thread is summed up first: once its provider has forgotten it, if a plugin says so",
    () =>
      Effect.gen(function* () {
        const usages = yield* Usages;
        const { id } = yield* startWith(SIMPLE);
        const from = (yield* usages.thread(id)).sumsUpFirstFrom ?? 0;
        expect(from).toBeGreaterThan(Date.now() + HOUR - 60_000);
        expect(from).toBeLessThanOrEqual(Date.now() + HOUR);
        yield* (yield* AgentRunner).compact(id);
        expect((yield* usages.thread(id)).sumsUpFirstFrom).toBeNull();
        yield* say(id, "again");
        expect((yield* usages.thread(id)).sumsUpFirstFrom).toBeGreaterThan(from);
        yield* (yield* Threads).update(id, { title: "never" });
        expect((yield* usages.thread(id)).sumsUpFirstFrom).toBeNull();
      }),
  );

  it.effect("sums a thread up before the message that asks for it, and not before the next one", () =>
    Effect.gen(function* () {
      const { id } = yield* startWith(SIMPLE);
      const before = yield* endOf(id);
      yield* send(id, "go on", { sumUpFirst: true });
      yield* settled(id, before);
      yield* say(id, "and on");
      expect(yield* kinds(id)).toEqual(["User", "Assistant", "Compaction", "User", "Assistant", "User", "Assistant"]);
    }),
  );

  it.effect("is seen to be summed up before a message from beginning to end, whatever its engine tells meanwhile", () =>
    Effect.gen(function* () {
      const { id } = yield* startWith(SIMPLE);
      const before = yield* endOf(id);
      yield* Effect.all([summing.close, begun.close]);
      yield* send(id, "go on", { sumUpFirst: true });
      yield* begun.await;
      expect(yield* isSeen(id)).toBe(true);
      yield* summing.open;
      yield* settled(id, before);
      expect(yield* isSeen(id)).toBe(false);
    }).pipe(Effect.ensuring(summing.open)),
  );

  it.effect("is seen to be summed up as its agent has to wait for that in the middle of its work", () =>
    Effect.gen(function* () {
      const { id } = yield* startWith(SIMPLE);
      const before = yield* endOf(id);
      yield* Effect.all([summing.close, begun.close]);
      yield* send(id, SUMS_UP_AT_WORK);
      yield* begun.await;
      expect(yield* isSeen(id)).toBe(true);
      yield* summing.open;
      yield* settled(id, before);
      expect(yield* isSeen(id)).toBe(false);
    }).pipe(Effect.ensuring(summing.open)),
  );

  it.effect("is seen to be summed up as a person asks for that, until it is stopped", () =>
    Effect.gen(function* () {
      const { id } = yield* startWith(SIMPLE);
      const { compact, stop } = yield* AgentRunner;
      yield* Effect.all([summing.close, begun.close]);
      const asked = yield* Effect.forkScoped(compact(id));
      yield* begun.await;
      expect(yield* isSeen(id)).toBe(true);
      yield* stop(id);
      // Who stops it is not told that it failed.
      yield* Fiber.join(asked);
      expect(yield* isSeen(id)).toBe(false);
      expect(yield* kinds(id)).toEqual(["User", "Assistant"]);
    }).pipe(Effect.scoped, Effect.ensuring(summing.open)),
  );

  it.effect("has the message wait if a person stops the summary, and does then as the next one says", () =>
    Effect.gen(function* () {
      const { id } = yield* startWith(SIMPLE);
      const { stop } = yield* AgentRunner;
      const threads = yield* Threads;
      yield* summing.close;
      yield* send(id, "go on", { sumUpFirst: true });
      const found = threads.get(id);
      yield* found.pipe(waitUntil("the agent at work", ({ state }) => state === "running"));
      yield* stop(id).pipe(
        Effect.andThen(pending(yield* ThreadInbox, id)),
        waitUntil("the message to wait", (all) => all.length === 1 && all.every(({ isHeld }) => isHeld)),
      );
      yield* found.pipe(waitUntil("the agent at rest", ({ state }) => state === "idle"));
      expect(yield* kinds(id)).toEqual(["User", "Assistant"]);
      yield* summing.open;
      yield* say(id, "all of it");
      expect(yield* kinds(id)).toEqual(["User", "Assistant", "User", "Assistant", "User", "Assistant"]);
    }).pipe(Effect.ensuring(summing.open)),
  );
});
