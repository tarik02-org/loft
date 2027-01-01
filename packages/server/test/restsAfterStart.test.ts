// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import { query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { ModelId, modelIdOf } from "@loft/domain/Model";
import type { ThreadId } from "@loft/domain/Thread";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import type { Engine } from "@loft/engine/Engine";
import { makeSimpleEngine } from "@loft/engine/testing/SimpleEngine";
import { claudePlugin } from "@loft/plugin-claude/server/plugin";
import { findProgram, hasProgram } from "@loft/plugin-claude/testing/hasProgram";
import { makeStandIn } from "@loft/plugin-claude/testing/standIn";
import { Engines } from "@loft/plugin/server/Engines";
import { Rests } from "@loft/plugin/server/Rests";
import type { Rest } from "@loft/plugin/server/Rests";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Logger from "effect/Logger";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Threads } from "../src/threads/Threads.ts";
import { hastenedTo } from "./support/hastened.ts";
import { CLAUDE, turnOnClaude } from "./support/kits/claude.ts";
import { provide, startWith } from "./support/kits/modelKit.ts";
import { say, settled } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart, runOutside, startAnother, stopServer } from "./support/loft/loftTest.ts";
import { itemsOf } from "./support/threads.ts";

// A thread rests for an hour, and a server not always lasts so long.

const HOUR = 3_600_000;

/** Its records outlive the servers. */
const engine = makeSimpleEngine({ id: "simple", store: new Map(), keeps: "at once", cache: HOUR });
/** The sessions that were opened. */
const opened: Array<string> = [];
/** What an agent waits for before it says that it has come to its end. All that its model said is known by then. */
let beforeEnd: Effect.Effect<void> = Effect.void;
const noting: Engine = {
  ...engine,
  open: ({ sink, ...options }) =>
    Effect.suspend(() => {
      opened.push(options.id);
      const record: typeof sink.record = (events) =>
        Effect.andThen(
          Effect.suspend(() => (events.some(({ _tag }) => _tag === "Ended") ? beforeEnd : Effect.void)),
          sink.record(events),
        );
      return engine.open({ ...options, sink: { ...sink, record } });
    }),
};
/** Plugins of a server, one of which notes what it is told of threads that rest. */
const pluginsOf = (heard: Array<Rest>) => [
  ServerPlugin.make({
    id: "simple",
    name: "Simple",
    description: "",
    layer: Engines.addMade(Effect.succeed(noting)),
  }),
  ServerPlugin.make({
    id: "watching",
    name: "Watching",
    description: "",
    layer: Rests.add((rest) =>
      Effect.suspend(() => {
        heard.push(rest);
        return Effect.never;
      }),
    ),
  }),
];

const first: Array<Rest> = [];
const plugins = pluginsOf(first);
/** Another process, with what the one before it left. */
const startAgain = Effect.suspend(() => {
  first.length = 0;
  return restart({ plugins });
});
const restIn = (heard: ReadonlyArray<Rest>, id: ThreadId) =>
  Effect.sync(() => heard.findLast((rest) => rest.thread.id === id)).pipe(
    waitUntil(`thread ${id} to rest`, (rest) => rest !== undefined),
    Effect.flatMap(Effect.fromNullishOr),
  );
const kinds = Effect.fnUntraced(function* (id: ThreadId) {
  return (yield* itemsOf(id)).map(({ content }) => content._tag);
});

const SIMPLE = ModelId.make("simple/echo");
const OPUS = "claude-opus-5-6";

type Body = Readonly<Record<string, unknown>>;
/** Without the marks of what is to be kept and for how long, which move on, and are no part of what is read. */
const unmarked = (part: unknown) => JSON.stringify(part).replaceAll(/,"cache_control":\{[^}]*\}/g, "");
/** What a provider reads before anything that is said, as it stands in the request. */
const beginningOf = (body: Body | undefined) => unmarked([body?.["tools"], body?.["system"]]);
/** What else has to be the same, or a provider finds nothing of what was said. */
const howOf = (body: Body | undefined) =>
  unmarked(["model", "thinking", "output_config", "tool_choice"].map((name) => body?.[name] ?? null));
const saidIn = (body: Body | undefined): ReadonlyArray<string> => {
  const messages = body?.["messages"];
  return Array.isArray(messages) ? messages.map(unmarked) : [];
};

layer(LoftThatStops({ plugins }), { excludeTestServices: true, timeout: "2 minutes" })((it) => {
  it.effect("goes on with the rest of a thread after a restart, and opens its session only as it is summed up", () =>
    Effect.gen(function* () {
      const { id } = yield* onServer(startWith(SIMPLE));
      const before = yield* restIn(first, id);
      yield* startAgain;
      opened.length = 0;
      const rest = yield* restIn(first, id);
      expect(Math.abs(rest.keptUntil - before.keptUntil)).toBeLessThan(1000);
      expect(rest.size).toBeGreaterThan(0);
      yield* Effect.sync(() => opened.length).pipe(stays((count) => count === 0));

      const said: Array<unknown> = [];
      const logger = Logger.make(({ message }) => said.push(message));
      const loggers = Effect.provideService(Logger.CurrentLoggers, new Set([logger]));
      expect(yield* loggers(rest.sumUp)).toBe(true);
      expect(yield* onServer(kinds(id))).toEqual(["User", "Assistant", "Compaction"]);
      expect(opened).toHaveLength(1);
      expect(JSON.stringify(said)).toContain(id);
      // Once is enough, and why it is not done again is in the log too.
      said.length = 0;
      expect(yield* loggers(rest.sumUp)).toBe(false);
      expect(JSON.stringify(said)).toContain(id);
    }),
  );

  it.effect("leaves a thread alone after a restart whose provider has forgotten it, or that was summed up", () =>
    Effect.gen(function* () {
      const forgotten = yield* onServer(startWith(SIMPLE));
      const done = yield* onServer(startWith(SIMPLE));
      const still = yield* onServer(startWith(SIMPLE));
      yield* onServer(Effect.flatMap(AgentRunner, ({ compact }) => compact(done.id)));
      yield* runOutside(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* query(sql`
            UPDATE engine_sessions SET cached_until = ${yield* now} - interval '1 minute' WHERE thread_id = ${forgotten.id}
          `);
        }),
      );
      yield* startAgain;
      yield* restIn(first, still.id);
      yield* Effect.sync(() => first.map(({ thread }) => thread.id)).pipe(
        stays((ids) => !ids.includes(forgotten.id) && !ids.includes(done.id)),
      );
    }),
  );

  it.effect("has one of two servers sum a thread up", () =>
    Effect.gen(function* () {
      const { id } = yield* onServer(startWith(SIMPLE));
      yield* startAgain;
      const second: Array<Rest> = [];
      const another = yield* startAnother({ plugins: pluginsOf(second) });
      const rests = [yield* restIn(first, id), yield* restIn(second, id)];
      const done = yield* Effect.forEach(rests, ({ sumUp }) => sumUp, { concurrency: "unbounded" });
      expect(done.filter((isDone) => isDone)).toHaveLength(1);
      expect(yield* onServer(kinds(id))).toEqual(["User", "Assistant", "Compaction"]);
      // Nor does it once the other one has ended.
      yield* another.stop;
      expect(yield* rests[0]?.sumUp ?? Effect.succeed(true)).toBe(false);
      expect(yield* onServer(kinds(id))).toEqual(["User", "Assistant", "Compaction"]);
    }),
  );

  it.effect("goes on with a thread whose agent came to its end at another server meanwhile", () =>
    Effect.gen(function* () {
      const second: Array<Rest> = [];
      yield* startAnother({ plugins: pluginsOf(second), clock: hastenedTo(0.01, "1 minute") });
      const { id } = yield* onServer(startWith(SIMPLE));
      yield* restIn(second, id);
    }),
  );

  it.effect("hears that a thread rests, also where it looked just before the agent came to its end", () =>
    Effect.gen(function* () {
      const second: Array<Rest> = [];
      yield* startAnother({ plugins: pluginsOf(second), clock: hastenedTo(0.001, "1 minute") });
      const [isEnding, goOn] = [yield* Latch.make(), yield* Latch.make()];
      beforeEnd = Effect.andThen(isEnding.open, goOn.await);
      const starting = yield* Effect.forkChild(onServer(startWith(SIMPLE)), { startImmediately: true });
      yield* isEnding.await;
      // It looks many times meanwhile, and nobody is told that something rests which still works.
      yield* Effect.sync(() => second.filter(({ thread }) => thread.state !== "idle").length).pipe(
        stays((count) => count === 0),
      );
      beforeEnd = Effect.void;
      yield* goOn.open;
      const { id } = yield* Fiber.join(starting);
      yield* restIn(second, id);
    }),
  );

  it.effect("hears anew of a thread that went on at another server, and rests again", () =>
    Effect.gen(function* () {
      const second: Array<Rest> = [];
      yield* startAnother({ plugins: pluginsOf(second), clock: hastenedTo(0.01, "1 minute") });
      const { id } = yield* onServer(startWith(SIMPLE));
      const { keptUntil } = yield* restIn(second, id);
      // Else both are kept until about the same time.
      yield* Clock.currentTimeMillis.pipe(waitUntil("a while to be over", (time) => time > keptUntil - HOUR + 1500));
      yield* onServer(say(id, "and more"));
      const isLater = (rest: Rest | undefined) => (rest?.keptUntil ?? 0) > keptUntil + 1000;
      yield* Effect.sync(() => second.findLast(({ thread }) => thread.id === id)).pipe(
        waitUntil("the rest of now", isLater),
      );
    }),
  );

  it.effect("sums a thread up that is due as the server that has it stops", () =>
    Effect.gen(function* () {
      const second: Array<Rest> = [];
      const another = yield* startAnother({ plugins: pluginsOf(second), clock: hastenedTo(0.01, "1 minute") });
      // Its session is still open there.
      const { id } = yield* onServer(startWith(SIMPLE));
      const { sumUp } = yield* restIn(second, id);
      const summing = yield* Effect.forkChild(sumUp, { startImmediately: true });
      yield* stopServer;
      expect(yield* Fiber.join(summing)).toBe(true);
      expect(yield* another.run(kinds(id))).toEqual(["User", "Assistant", "Compaction"]);
      yield* startAgain;
    }),
  );

  it.effect("does not sum a thread up that works with something else now", () =>
    Effect.gen(function* () {
      const { id } = yield* onServer(startWith(SIMPLE));
      const rest = yield* restIn(first, id);
      yield* onServer(Effect.flatMap(Threads, ({ update }) => update(id, { effort: "high" })));
      expect(yield* rest.sumUp).toBe(false);
      expect(yield* onServer(kinds(id))).toEqual(["User", "Assistant"]);
    }),
  );

  it.effect("has Pi ask within what the provider still keeps, after a restart too", () =>
    Effect.gen(function* () {
      const { apis, name } = yield* onServer(provide({ [OPUS]: {} }));
      const { id } = yield* onServer(
        Effect.gen(function* () {
          const thread = yield* startWith(modelIdOf(name, OPUS), "pears ".repeat(15_000));
          yield* say(thread.id, "plums ".repeat(15_000));
          yield* say(thread.id, "figs");
          return thread;
        }),
      );
      const before = apis.asked.at(-1)?.body;
      yield* startAgain;
      const { sumUp } = yield* restIn(first, id);
      const count = apis.asked.length;
      expect(yield* sumUp).toBe(true);
      const asked = apis.asked.slice(count).map(({ body }) => body);
      expect(asked).toHaveLength(1);
      expect(beginningOf(asked[0])).toBe(beginningOf(before));
      expect(howOf(asked[0])).toBe(howOf(before));
      expect(saidIn(asked[0]).slice(0, saidIn(before).length)).toEqual(saidIn(before));
    }),
  );

  it.effect.skipIf(!hasProgram)("has Claude Agent ask within what the provider still keeps, after a restart too", () =>
    Effect.gen(function* () {
      const api = yield* makeStandIn({ caches: true });
      const program = yield* Effect.provide(findProgram, NodeServices.layer);
      const options = { plugins: [...plugins, claudePlugin], variables: { LOFT_CLAUDE_PROGRAM: program } };
      yield* restart(options);
      const id = yield* onServer(
        Effect.gen(function* () {
          yield* turnOnClaude(api.url);
          const thread = yield* (yield* Threads).start("user", {
            place: { parentId: null, environmentIds: [] },
            ...CLAUDE,
            effort: null,
            title: "made here",
            message: { text: "pears", attachmentIds: [] },
          });
          yield* (yield* AgentRunner).wake(thread.id);
          yield* settled(thread.id, 0);
          return thread.id;
        }),
      );
      const before = api.requests.at(-1)?.body;
      first.length = 0;
      yield* restart(options);
      const { sumUp } = yield* restIn(first, id);
      const count = api.requests.length;
      expect(yield* sumUp).toBe(true);
      const asked = api.requests.slice(count).map(({ body }) => body);
      expect(asked).toHaveLength(1);
      expect(beginningOf(asked[0])).toBe(beginningOf(before));
      expect(howOf(asked[0])).toBe(howOf(before));
      expect(saidIn(asked[0]).slice(0, saidIn(before).length)).toEqual(saidIn(before));
    }),
  );
});
