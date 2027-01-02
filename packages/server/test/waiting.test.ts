// @module-tag database
import { PluginId } from "@loft/domain/Plugin";
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Waits } from "@loft/plugin/server/Waits";
import type { PluginWait } from "@loft/plugin/server/Waits";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { Subscriptions } from "../src/events/Subscriptions.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Waiting } from "../src/threads/Waiting.ts";
import { askedBy, environment, leftCall, quiet, say, start, thread, zone } from "./support/loft/acting.ts";
import { BOIL, kettlePlugin } from "./support/kits/kettle.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, linesIn, make, untilMade } from "./support/plain.ts";
import { childrenOf, linkTo } from "./support/threads.ts";

const ofSea: Array<PluginWait> = [];
const sea = ServerPlugin.make({
  id: "sea",
  name: "Sea",
  description: "",
  layer: Waits.add({
    of: (threads) =>
      Effect.sync(() => ofSea.filter(({ threadId }) => threads === undefined || threads.includes(threadId))),
  }),
});

const waitsOf = (id: Thread.ThreadId) => Effect.flatMap(Waiting, (waiting) => waiting.of(id));
/** Once it waits for as many things. */
const untilWaits = (id: Thread.ThreadId, count: number) =>
  waitsOf(id).pipe(waitUntil(`${count} things that thread ${id} waits for`, (all) => all.length === count));
/** As if a person had asked for that at a limit. */
const resumeAt = Effect.fnUntraced(function* (id: Thread.ThreadId, at: number) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE threads SET resume_at = to_timestamp(${at}::float8 / 1000) WHERE id = ${id}`;
});
/** One that rests, with an environment, and a command there that goes on until `go` is made. */
const withCommand = Effect.gen(function* () {
  const env = yield* environment((yield* zone).id);
  const { id, projectId } = yield* thread([env]);
  const [began, go] = [`${env.cwd}/began`, `${env.cwd}/go`];
  const command = `echo $$ >> ${began}; ${untilMade(go)}; echo tested`;
  return {
    id,
    projectId,
    env,
    began,
    go,
    told: `$ ${command}`,
    task: call("bash", { at: env.name, command, description: "Run the tests" }),
  };
});

layer(LoftTest({ plugins: [sea, kettlePlugin] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("says nothing of a thread that nothing will wake", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      expect(yield* waitsOf(id)).toEqual([]);
      expect((yield* (yield* Waiting).all).has(id)).toBe(false);
    }),
  );

  it.effect("says which command an agent went on without, until that has ended", () =>
    Effect.gen(function* () {
      const { id, began, go, task } = yield* withCommand;
      const from = Date.now();
      yield* start(id, task);
      yield* linesIn(began, 1);
      yield* start(id, "be quick");
      yield* leftCall(id);
      // What it went on for waits too, until the agent has taken it in.
      yield* untilWaits(id, 1);
      const waits = yield* waitsOf(id);
      expect(waits).toMatchObject([{ _tag: "Call", tool: "bash", name: "Run the tests" }]);
      expect(waits[0]?.since).toBeGreaterThan(from - 1000);
      expect((yield* (yield* Waiting).all).get(id)).toEqual(waits);
      yield* make(go);
      yield* untilWaits(id, 0);
    }),
  );

  it.effect("says nothing of a call that waits for the person, whose agent goes on once they have answered", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      yield* start(id, call("delegate", { title: "Make tea", task: BOIL }));
      const [child] = yield* childrenOf(id).pipe(waitUntil("the subagent", (children) => children.length === 1));
      const helper = yield* Effect.fromNullishOr(child);
      yield* askedBy(helper.id);
      yield* start(helper.id, "at five");
      yield* leftCall(helper.id);
      yield* (yield* Threads).get(helper.id).pipe(waitUntil("the subagent at rest", ({ state }) => state === "idle"));
      expect(yield* waitsOf(helper.id)).toEqual([]);
      // The answer to its own agent is still to come.
      expect(yield* waitsOf(id)).toMatchObject([{ _tag: "Subagent", threadId: helper.id }]);
    }),
  );

  it.effect("says which subagent is to answer, also as its agent's run ends, until it has", () =>
    Effect.gen(function* () {
      const { id, began, go, task } = yield* withCommand;
      yield* say(id, call("delegate", { title: "Look at the tests", task }));
      const [child] = yield* childrenOf(id);
      yield* linesIn(began, 1);
      expect(yield* waitsOf(id)).toMatchObject([{ _tag: "Subagent", threadId: child?.id, name: "Look at the tests" }]);
      yield* make(go);
      yield* quiet(id, 1);
      expect(yield* waitsOf(id)).toEqual([]);
      // A person who goes on there has nothing to do with the task.
      if (child !== undefined) {
        yield* say(child.id, "and more");
        expect(yield* waitsOf(id)).toEqual([]);
      }
    }),
  );

  it.effect("says which thread was asked, for as long as its answer is to come", () =>
    Effect.gen(function* () {
      const other = yield* withCommand;
      const asker = yield* thread([other.env], other.projectId);
      yield* say(asker.id, call("tell_thread", { thread: linkTo(other.id), message: other.told }));
      yield* linesIn(other.began, 1);
      expect(yield* waitsOf(asker.id)).toMatchObject([{ _tag: "Thread", threadId: other.id, name: "test" }]);
      expect((yield* (yield* Waiting).all).get(asker.id)).toEqual(yield* waitsOf(asker.id));
      yield* make(other.go);
      yield* quiet(asker.id, 1);
      expect(yield* waitsOf(asker.id)).toEqual([]);
      expect(yield* waitsOf(other.id)).toEqual([]);
    }),
  );

  it.effect("says what a thread listens to, by the name that people know it by", () =>
    Effect.gen(function* () {
      const [one, two] = [yield* thread(), yield* thread()];
      const subscriptions = yield* Subscriptions;
      const { id: subscriptionId } = yield* subscriptions.subscribe(one.id, {
        server: "Loft",
        event: "thread.failed",
        arguments: { thread: linkTo(two.id) },
        note: "Look why",
        until: { events: null, at: null },
      });
      const waits = yield* untilWaits(one.id, 1);
      expect(waits).toMatchObject([{ _tag: "Event", subscriptionId, name: "test fails" }]);
      yield* subscriptions.end(subscriptionId, "person");
      expect(yield* waitsOf(one.id)).toEqual([]);
    }),
  );

  it.effect("has plugins say what of theirs wakes a thread, and what comes again and again", () =>
    Effect.gen(function* () {
      const [one, two] = [yield* thread(), yield* thread()];
      ofSea.push(
        { threadId: one.id, id: "tide", name: "High water", kind: "work", since: 1000, at: 2000 },
        { threadId: two.id, id: "watch", name: "The lamp", kind: "repeats", since: 1000 },
      );
      const plugin = PluginId.make("sea");
      const tide = { _tag: "OfPlugin", plugin, id: "tide", name: "High water", kind: "work", since: 1000, at: 2000 };
      const lamp = { _tag: "OfPlugin", plugin, id: "watch", name: "The lamp", kind: "repeats", since: 1000 };
      expect(yield* waitsOf(one.id)).toEqual([tide]);
      const all = yield* (yield* Waiting).all;
      expect([all.get(one.id), all.get(two.id)]).toEqual([[tide], [lamp]]);
    }),
  );

  it.effect("says when a limit is reset after which a thread goes on", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const at = Date.now() + 3_600_000;
      yield* resumeAt(id, at);
      const [limit] = yield* untilWaits(id, 1);
      expect(limit).toMatchObject({ _tag: "Limit", at });
    }),
  );
});
