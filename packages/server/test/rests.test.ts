// @module-tag database
import type { Rest } from "@loft/plugin/server/Rests";
import { draftAt } from "@loft/plugin/host/viewValues";
import { Rests } from "@loft/plugin/server/Rests";
import { Engines } from "@loft/plugin/server/Engines";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import type { ThreadId } from "@loft/domain/Thread";
import { PageId } from "@loft/domain/View";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import { makeSimpleEngine } from "@loft/engine/testing/SimpleEngine";
import { ModelId } from "@loft/domain/Model";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import { expect, layer } from "@effect/vitest";

import { makeProject } from "../src/actions/makeProject.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Views } from "../src/views/Views.ts";
import { say } from "./support/loft/acting.ts";
import { startWith } from "./support/kits/modelKit.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { itemsOf } from "./support/threads.ts";

const HOUR = 3_600_000;

/** What the plugin was told of threads that rest, and which of them went on. */
const heard: Array<Rest> = [];
const wentOn: Array<ThreadId> = [];
const watching = ServerPlugin.make({
  id: "watching",
  name: "Watching",
  description: "",
  layer: Rests.add((rest) =>
    Effect.suspend(() => {
      heard.push(rest);
      return Effect.never;
    }).pipe(Effect.onInterrupt(() => Effect.sync(() => void wentOn.push(rest.thread.id)))),
  ),
});
/** What a summary waits for. */
let summing: Effect.Effect<void> = Effect.void;
const simplePlugin = ServerPlugin.make({
  id: "simple",
  name: "Simple",
  description: "",
  layer: Engines.addMade(
    Effect.sync(() =>
      makeSimpleEngine({ id: "simple", store: new Map(), cache: HOUR, summing: Effect.suspend(() => summing) }),
    ),
  ),
});

const restOf = (id: ThreadId) =>
  Effect.sync(() => heard.findLast((rest) => rest.thread.id === id)).pipe(
    waitUntil(`thread ${id} to rest`, (rest) => rest !== undefined),
    Effect.flatMap(Effect.fromNullishOr),
  );
const kinds = Effect.fnUntraced(function* (id: ThreadId) {
  return (yield* itemsOf(id)).map(({ content }) => content._tag);
});

/** Of the engine here, whose provider keeps conversations. */
const SIMPLE = ModelId.make("simple/echo");

layer(LoftTest({ plugins: [watching, simplePlugin] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("tells a plugin of a thread that rests, until its agent goes on", () =>
    Effect.gen(function* () {
      const { id } = yield* startWith(SIMPLE);
      const rest = yield* restOf(id);
      expect(rest.size).toBeGreaterThan(0);
      expect(rest.keptUntil).toBeGreaterThan(Date.now());
      expect(wentOn).not.toContain(id);
      yield* say(id, "hello");
      yield* Effect.sync(() => wentOn.includes(id)).pipe(waitUntil("the plugin to be interrupted", (isOver) => isOver));
      yield* restOf(id).pipe(waitUntil("another rest", ({ keptUntil }) => keptUntil > rest.keptUntil));
    }),
  );

  it.effect("makes a project while a plugin waits for the end of the cache", () =>
    Effect.gen(function* () {
      const { projectId } = yield* startWith(SIMPLE);
      const { id } = yield* startWith(SIMPLE, "another", { projectId });
      const { sumUp } = yield* restOf(id);

      const made = yield* makeProject(id);
      expect((yield* (yield* Threads).get(id)).projectId).toBe(made.id);
      expect(yield* sumUp).toBe(true);
    }),
  );

  it.effect("sums a thread up for a plugin, but not while somebody writes in it", () =>
    Effect.gen(function* () {
      const { id, projectId } = yield* startWith(SIMPLE);
      const { sumUp } = yield* restOf(id);
      const views = yield* Views;
      const page = PageId.make("00000000-0000-4000-8000-000000000009");
      const draft = draftAt(`thread ${id}`);
      yield* views.save(projectId, page, [{ ...draft, value: '{"document":null,"files":[]}' }]);
      expect(yield* sumUp).toBe(false);
      yield* views.save(projectId, page, [{ ...draft, value: null }]);
      expect(yield* sumUp).toBe(true);
      expect(yield* kinds(id)).toEqual(["User", "Assistant", "Compaction"]);
    }),
  );

  it.effect("does not sum up again what a person had summed up while it rested", () =>
    Effect.gen(function* () {
      const { id } = yield* startWith(SIMPLE);
      const { sumUp } = yield* restOf(id);
      yield* (yield* AgentRunner).compact(id);
      // Nor is a plugin told of what it was before.
      yield* Effect.sync(() => heard.filter((rest) => rest.thread.id === id)).pipe(stays((all) => all.length === 1));
      expect(yield* sumUp).toBe(false);
      expect(yield* kinds(id)).toEqual(["User", "Assistant", "Compaction"]);
    }),
  );

  it.effect("says so where a person goes on while a thread is summed up", () =>
    Effect.gen(function* () {
      const { id } = yield* startWith(SIMPLE);
      const { sumUp } = yield* restOf(id);
      const begun = yield* Deferred.make<void>();
      summing = Effect.andThen(Deferred.succeed(begun, undefined), Effect.never);
      const said: Array<unknown> = [];
      const logger = Logger.make(({ message }) => said.push(message));
      // What waits for it ends as the thread goes on.
      const waiting = yield* Effect.forkChild(Effect.provideService(sumUp, Logger.CurrentLoggers, new Set([logger])));
      yield* Deferred.await(begun);
      yield* Fiber.interrupt(waiting);
      summing = Effect.void;
      expect(JSON.stringify(said)).toContain(id);
      expect(JSON.stringify(said)).toContain("went on");
    }),
  );

  it.effect("tells nobody of a thread that no person has written in", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const { projectId, model } = yield* startWith(SIMPLE);
      const message = { text: "tidy up", attachmentIds: [], ceiling: null };
      const { id } = yield* threads.start("automation", {
        place: { projectId },
        model,
        effort: null,
        message,
        title: "Tidy",
      });
      yield* (yield* AgentRunner).wake(id);
      yield* threads.get(id).pipe(waitUntil("the automation to be done", ({ state }) => state === "idle"));
      yield* Effect.sync(() => heard.filter((rest) => rest.thread.id === id)).pipe(stays((all) => all.length === 0));
    }),
  );
});
