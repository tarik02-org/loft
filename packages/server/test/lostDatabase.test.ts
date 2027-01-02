// @module-tag database
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as SqlClient from "effect/sql/SqlClient";
import { afterEach, expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { AgentSessions } from "../src/agent/AgentSessions.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, say, start, thread, zone } from "./support/loft/acting.ts";
import { LoftTest, runOutside } from "./support/loft/loftTest.ts";
import { databaseMissed, loseDatabase } from "./support/loft/losable.ts";
import { call, linesIn, make, resultOf, texts, untilMade } from "./support/plain.ts";
import { itemsOf } from "./support/threads.ts";

afterEach(() => {
  loseDatabase(false);
});

/** Has something happen while the database is away, which is back once somebody has missed it. */
const whileLost = Effect.fnUntraced(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
  const missed = yield* Effect.forkChild(databaseMissed, { startImmediately: true });
  loseDatabase(true);
  yield* effect;
  yield* Fiber.join(missed);
  loseDatabase(false);
});

/** What a thread came to, however long that takes. */
const ended = Effect.fnUntraced(function* (id: Parameters<typeof say>[0]) {
  const threads = yield* Threads;
  const { state } = yield* threads.get(id).pipe(waitUntil(`thread ${id} at rest`, (one) => one.state !== "running"));
  return { state, items: yield* itemsOf(id) };
});

const isThere = <A, E, R>(ask: Effect.Effect<A, E, R>) => Effect.map(Effect.exit(ask), Exit.isSuccess);

const rename = (from: string, to: string) =>
  runOutside(
    Effect.flatMap(SqlClient.SqlClient, (sql) => Effect.orDie(sql`ALTER TABLE ${sql(from)} RENAME TO ${sql(to)}`)),
  );

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("goes on with a run after the database was away for a while", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const { id } = yield* thread([env]);
      yield* start(
        id,
        call("bash", {
          command: `echo ran >> ${env.cwd}/log; ${untilMade(`${env.cwd}/go`)}; echo printed; cat ${env.cwd}/log`,
        }),
      );
      yield* linesIn(`${env.cwd}/log`, 1);
      // Away as the command prints and ends.
      yield* whileLost(make(`${env.cwd}/go`));
      const first = yield* ended(id);
      const next = texts(yield* say(id, "still there?"));
      expect(first.state).toBe("idle");
      // Once: it was not started again.
      expect(resultOf(first.items)).toMatchObject({ isError: false, text: "printed\nran" });
      expect(next.at(-1)).toContain("still there?");
    }),
  );

  it.effect("starts a run that found no database", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      yield* (yield* Threads).enqueue(id, { source: "user", text: "hello from before" });
      // Nobody wakes it a second time.
      yield* whileLost(Effect.flatMap(AgentRunner, ({ wake }) => wake(id)));
      yield* itemsOf(id).pipe(
        waitUntil("the answer", (all) => texts(all).some((text) => text.includes("said: **hello from before"))),
      );
      const { state, items } = yield* ended(id);
      expect(state).toBe("idle");
      expect(texts(items).filter((text) => text === "hello from before")).toHaveLength(1);
    }),
  );

  it.effect("opens a session once the database is back, though nobody saw the one fail that was opened meanwhile", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const sessions = yield* AgentSessions;
      yield* sessions.drop(id);
      loseDatabase(true);
      // As a run does that is over when its lease is, before the session has answered.
      const opened = yield* Effect.exit(Effect.scoped(sessions.get(id)));
      loseDatabase(false);
      expect(Exit.isFailure(opened)).toBe(true);
      // Both asked for again and again, as runs do.
      yield* isThere(Effect.scoped(sessions.lease(id))).pipe(waitUntil("the lease", (there) => there));
      yield* isThere(Effect.scoped(sessions.get(id))).pipe(waitUntil("the session", (there) => there));
    }),
  );

  it.effect("works, for all who look, from the moment that a message is stored until it is answered", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const env = yield* environment((yield* zone).id);
      const { id } = yield* thread([env]);
      yield* start(id, `$ echo > ${env.cwd}/log; ${untilMade(`${env.cwd}/go`)}; echo one`);
      yield* linesIn(`${env.cwd}/log`, 1);
      // Nobody says that it is there: the run that goes on has to find it.
      yield* threads.enqueue(id, { source: "user", text: "and two?" });
      yield* make(`${env.cwd}/go`);
      const after = yield* ended(id);
      yield* threads.enqueue(id, { source: "user", text: "and three?" });
      const stored = yield* threads.get(id);
      expect(stored.state).toBe("running");
      expect(after.state).toBe("idle");
      // What the command came to may have been told after that, and answered too.
      const asked = after.items.findIndex(({ content }) => content._tag === "User" && content.text === "and two?");
      expect(asked).toBeGreaterThan(0);
      expect(texts(after.items.slice(asked + 1)).join("\n")).toContain("and two?");
    }),
  );

  it.effect("answers a message that nobody knows was stored, once the database is back", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      yield* (yield* Threads).enqueue(id, { source: "user", text: "hello?" });
      yield* runOutside(
        Effect.flatMap(
          SqlClient.SqlClient,
          (sql) => sql`
                SELECT pg_terminate_backend(pid) FROM pg_stat_activity
                WHERE datname = current_database() AND query LIKE 'LISTEN%'
              `,
        ),
      );
      const items = (yield* ended(id)).items;
      expect(texts(items).at(-1)).toContain("hello?");
    }),
  );

  it.effect("says that a run failed when the database refuses what is asked, and works again after", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const created = yield* thread([env]);
      yield* start(created.id, `$ echo > ${env.cwd}/log; ${untilMade(`${env.cwd}/go`)}; echo one`);
      yield* linesIn(`${env.cwd}/log`, 1);
      const id = created.id;
      const cwd = env.cwd;
      yield* rename("items", "items_away");
      yield* make(`${cwd}/go`);
      const failed = yield* Effect.flatMap(Threads, (threads) =>
        threads.get(id).pipe(waitUntil(`thread ${id} at rest`, (one) => one.state !== "running")),
      );
      yield* rename("items_away", "items");
      expect(failed.state).toBe("failed");
      // The command that the failed run began may still come to its end. Then the agent goes on without it for the message,
      // as for any that a person writes, and what it came to is told after that, or before.
      yield* say(id, "and now?");
      const threads = yield* Threads;
      const now = Effect.gen(function* () {
        const { state } = yield* threads.get(id);
        const contents = (yield* itemsOf(id)).map(({ content }) => content);
        return {
          state,
          answers: contents.flatMap((content) => (content._tag === "Assistant" ? [content.text] : [])),
          left: contents.flatMap((content) =>
            content._tag === "ToolResult" && content.left === "goesOn" ? [content.callId] : [],
          ),
          told: contents.flatMap((content) => (content._tag === "Outcome" ? [content.callId] : [])),
        };
      });
      const { answers, left, told } = yield* now.pipe(
        waitUntil(
          `thread ${id} at rest, with what its calls came to`,
          (seen) => seen.state !== "running" && seen.told.length >= seen.left.length,
        ),
      );

      expect(answers).toContainEqual(expect.stringContaining("and now?"));
      // Of each once.
      expect(told).toEqual(left);
    }),
  );
});
