// @module-tag database
import { databaseNow } from "@loft/database/time";
import type * as Thread from "@loft/domain/Thread";
import { stays, waitFor } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, settled, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart, runOutside, stopServer } from "./support/loft/loftTest.ts";
import { linesIn, texts } from "./support/plain.ts";
import { itemsOf } from "./support/threads.ts";

/** The server that had a thread, and is gone without a word. */
const KILLED = "0b7a1f0e-52a1-4a55-9d0a-6f4e3b1c2d09";

const lastPosition = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  return (yield* itemsOf(id)).at(-1)?.position ?? 0;
});

/** Stops the agent of a thread while a command runs, and what comes while it does. */
const stopping = Effect.fnUntraced(function* <E, R>(id: Thread.ThreadId, meanwhile: Effect.Effect<void, E, R>) {
  const before = yield* lastPosition(id);
  yield* (yield* Threads).enqueue(id, { source: "user", text: "$ echo so far; sleep 60" });
  const runner = yield* AgentRunner;
  yield* runner.wake(id);
  yield* (yield* ThreadEvents).after(id, null).pipe(
    Stream.takeUntil(
      (event) => event._tag === "Live" && event.live.tools.some((tool) => tool.output.includes("so far")),
    ),
    Stream.runDrain,
    waitFor("the first words of the command"),
  );
  yield* meanwhile;
  yield* runner.stop(id);
  yield* settled(id, before);
});
const withCommands = Effect.gen(function* () {
  return yield* thread([yield* environment((yield* zone).id)]);
});
const stopped = Effect.tap(withCommands, ({ id }) => stopping(id, Effect.void));

layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("goes on after a person stopped it, and is told that, and not of an error", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* stopped;
        const before = yield* lastPosition(id);
        yield* (yield* AgentRunner).goOn(id);
        const items = yield* settled(id, before);
        expect(items[0]?.content).toMatchObject({ _tag: "Restart", after: "stopped" });
        // The demo model says what it was told.
        const told = texts(items).at(-1) ?? "";
        expect(told).toContain("The person stopped you");
        expect(told).toContain("Go on with what you were doing");
        expect(told).not.toMatch(/error|server/i);
      }),
    ),
  );

  it.effect("stops for good where a server was killed that had it, also before another one has taken it up", () =>
    Effect.gen(function* () {
      const { id, before } = yield* onServer(
        Effect.gen(function* () {
          const env = yield* environment((yield* zone).id);
          const created = yield* thread([env]);
          const position = yield* lastPosition(created.id);
          yield* start(created.id, `$ echo >> ${env.cwd}/log; sleep 60`);
          yield* linesIn(`${env.cwd}/log`, 1);
          return { id: created.id, before: position };
        }),
      );
      yield* stopServer;
      yield* runOutside(
        Effect.flatMap(
          SqlClient.SqlClient,
          (sql) => sql`
            UPDATE thread_leases SET holder = ${KILLED}, epoch = epoch + 1, expires_at = ${databaseNow} + interval '3 seconds'
            WHERE thread_id = ${id}
          `,
        ),
      );
      yield* restart();
      const items = yield* onServer(
        Effect.gen(function* () {
          // It finds that another one has the thread, and waits until that is over.
          const threads = yield* Threads;
          yield* threads.get(id).pipe(stays(({ state }) => state === "running"));
          // Unless this server has it by now, as it may where it took long to start: nobody takes it from one that lives.
          const sql = yield* SqlClient.SqlClient;
          yield* sql`
            UPDATE thread_leases SET expires_at = ${databaseNow} - interval '1 second'
            WHERE thread_id = ${id} AND holder = ${KILLED}
          `;
          yield* (yield* AgentRunner).stop(id);
          return yield* settled(id, before);
        }),
      );
      // Nothing is said about a command that was only ended because of the stop.
      expect(items.filter(({ content }) => content._tag === "Assistant")).toHaveLength(1);
    }),
  );
});
