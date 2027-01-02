// @module-tag database
import { databaseNow } from "@loft/database/time";
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as JsonText from "@loft/utils/JsonText";
import { expect, layer } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { TurnSlots } from "../src/agent/TurnSlots.ts";
import { pending, ThreadInbox } from "../src/history/ThreadInbox.ts";
import { Threads } from "../src/threads/Threads.ts";
import { hastenedTo } from "./support/hastened.ts";
import { quiet, settled, start, thread } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart, startAnother } from "./support/loft/loftTest.ts";
import { call, reportsIn, resultOf } from "./support/plain.ts";
import { itemsOf, lastPosition } from "./support/threads.ts";

const options = { clock: hastenedTo(0.02, Duration.seconds(10)) };
/** Some seconds of an answer, for which its model is at work all the time. */
const TALKS = `= ${"tide ".repeat(8000)}`;
const script = (code: string) => call("codemode", { code });

/** Lets only one turn be at work with the model that all threads have here, for as long as a test takes. */
const withOne = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.acquireUseRelease(
      sql`INSERT INTO provider_limits (provider, limits) VALUES ('demo', '{"all":1,"models":{}}')`,
      () => effect,
      () => Effect.orDie(sql`DELETE FROM provider_limits`),
    ),
  );

const get = (id: Thread.ThreadId) => Effect.flatMap(Threads, (threads) => threads.get(id));
const until = (id: Thread.ThreadId, state: "waits" | "works" | "rests") =>
  get(id).pipe(waitUntil(`a slot that ${state}`, ({ slot }) => slot?.state === state));
/** When its agent had said all that it was asked for last. */
const answeredAt = (id: Thread.ThreadId, after: number) =>
  Effect.map(settled(id, after), (items) => items.at(-1)?.createdAt ?? 0);
const slotsLeft = Effect.flatMap(SqlClient.SqlClient, (sql) => sql`SELECT thread_id FROM turn_slots`);

layer(LoftThatStops(options), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect.each(["delegate", "start_thread"])(
    "has an agent that waits for its %s leave the only slot to that, and go on after it",
    (tool) =>
      onServer(
        withOne(
          Effect.gen(function* () {
            const { id } = yield* thread();
            yield* start(
              id,
              script(`
              const started = await tools.${tool}({ title: "boat", task: "one" });
              const [{ state }] = await tools.wait_for_threads({ threads: [started] });
              return "it is " + state;
            `),
            );
            yield* until(id, "rests");
            expect(resultOf(yield* quiet(id, 0))).toMatchObject({ isError: false, text: "it is done" });
            yield* slotsLeft.pipe(waitUntil("no slot taken", (all) => all.length === 0));
          }),
        ),
      ),
  );

  it.effect("has the person's turn begin before one of an automation that came first", () =>
    onServer(
      withOne(
        Effect.gen(function* () {
          const [busy, automatic, mine] = [yield* thread(), yield* thread(), yield* thread()];
          yield* start(busy.id, TALKS);
          yield* until(busy.id, "works");
          const before = yield* lastPosition(automatic.id);
          yield* (yield* Threads).enqueue(automatic.id, { source: "automation", text: "look again", ceiling: null });
          yield* (yield* AgentRunner).wake(automatic.id);
          yield* until(automatic.id, "waits");
          yield* start(mine.id, "and now");
          expect((yield* until(mine.id, "waits")).slot).toMatchObject({ turnFor: "person" });
          expect(yield* (yield* TurnSlots).lineOf(mine.id)).toMatchObject({
            by: "provider",
            most: 1,
            atWork: [{ id: busy.id, title: busy.title }],
            ahead: 0,
          });
          expect(yield* (yield* TurnSlots).lineOf(automatic.id)).toMatchObject({ ahead: 1 });

          const [itsEnd, myEnd] = yield* Effect.all([answeredAt(automatic.id, before), answeredAt(mine.id, before)], {
            concurrency: 2,
          });
          expect(myEnd).toBeLessThanOrEqual(itsEnd);
        }),
      ),
    ),
  );

  it.effect("begins past the limit for the person, and stops in the line without having begun", () =>
    onServer(
      withOne(
        Effect.gen(function* () {
          const [busy, next, stopped] = [yield* thread(), yield* thread(), yield* thread()];
          yield* start(busy.id, TALKS);
          yield* until(busy.id, "works");
          const before = yield* lastPosition(next.id);
          yield* start(next.id, "and now");
          yield* until(next.id, "waits");
          yield* (yield* TurnSlots).startNow(next.id);
          yield* settled(next.id, before);
          expect((yield* get(busy.id)).slot).toMatchObject({ state: "works" });

          yield* start(stopped.id, "me too");
          yield* until(stopped.id, "waits");
          yield* (yield* AgentRunner).stop(stopped.id);
          const rested = yield* get(stopped.id).pipe(waitUntil("it at rest", ({ state }) => state !== "running"));
          expect(rested).toMatchObject({ result: "stopped", held: 1 });
          expect(yield* pending(yield* ThreadInbox, stopped.id)).toMatchObject([{ isHeld: true }]);
          expect(yield* itemsOf(stopped.id)).toHaveLength(before);
          yield* (yield* AgentRunner).stop(busy.id);
        }),
      ),
    ),
  );

  it.effect("has a sixth subagent wait for one of five to be done, in place of a refusal", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* thread();
        yield* start(
          id,
          script(`
            const tasks = Array.from({ length: 6 }, (_, at) => at < 5 ? ${JsonText.of(TALKS)} : "short");
            const started = [];
            for (const task of tasks) started.push(await tools.delegate({ title: "boat", task }));
            return "started " + started.length;
          `),
        );
        const all = yield* Effect.flatMap(Threads, () => itemsOf(id)).pipe(Effect.andThen(quiet(id, 6)));
        expect(resultOf(all)?.text).toBe("started 6");
        expect(reportsIn(all)).toHaveLength(6);
      }),
    ),
  );

  it.effect("counts turns of all servers together, but for those of one that is gone", () =>
    Effect.gen(function* () {
      const other = yield* startAnother(options);
      const ids = yield* onServer(
        Effect.gen(function* () {
          return { here: (yield* thread()).id, there: (yield* thread()).id, lost: (yield* thread()).id };
        }),
      );
      yield* onServer(
        withOne(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* start(ids.here, TALKS);
            yield* until(ids.here, "works");
            yield* other.run(start(ids.there, "and now"));
            yield* until(ids.there, "waits");
            yield* (yield* AgentRunner).stop(ids.here);
            yield* until(ids.here, "works").pipe(Effect.timeoutOption("100 millis"));
            const after = yield* settled(ids.there, 2);
            expect(after.at(-1)?.content).toMatchObject({ _tag: "Assistant", error: null });

            // As a process that was killed leaves them: its lease ends, and its slot is still there.
            yield* sql`
            INSERT INTO thread_leases (thread_id, holder, epoch, expires_at)
            VALUES (${ids.lost}::uuid, '00000000-0000-4000-8000-00000000dead', 9, ${databaseNow} - interval '1 second')
            ON CONFLICT (thread_id) DO UPDATE SET holder = excluded.holder, expires_at = excluded.expires_at
          `;
            yield* sql`
            INSERT INTO turn_slots (thread_id, model, state, turn_for, since, server)
            VALUES (${ids.lost}::uuid, 'demo/echo', 'works', 'person', ${databaseNow}, '00000000-0000-4000-8000-00000000dead')
          `;
            const before = yield* lastPosition(ids.here);
            yield* start(ids.here, "once more");
            expect((yield* settled(ids.here, before)).at(-1)?.content).toMatchObject({
              _tag: "Assistant",
              error: null,
            });
            yield* sql`DELETE FROM turn_slots`;
          }),
        ),
      );
      yield* other.stop;
    }).pipe(Effect.scoped),
  );

  it.effect("keeps its place in the line over a restart", () =>
    Effect.gen(function* () {
      const ids = yield* onServer(
        Effect.gen(function* () {
          const [busy, next] = [yield* thread(), yield* thread()];
          yield* (yield* SqlClient.SqlClient)`
            INSERT INTO provider_limits (provider, limits) VALUES ('demo', '{"all":1,"models":{}}')
          `;
          yield* start(busy.id, TALKS);
          yield* until(busy.id, "works");
          yield* start(next.id, "and now");
          const { slot } = yield* until(next.id, "waits");
          return { next: next.id, since: slot?.since };
        }),
      );
      yield* restart(options);
      yield* onServer(
        Effect.gen(function* () {
          const { slot } = yield* get(ids.next);
          expect(slot?.since ?? ids.since).toBe(ids.since);
          expect((yield* settled(ids.next, 2)).at(-1)?.content).toMatchObject({ _tag: "Assistant", error: null });
          yield* (yield* SqlClient.SqlClient)`DELETE FROM provider_limits`;
        }),
      );
    }),
  );
});
