// @module-tag database
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import { query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import type { PluginInfo } from "@loft/domain/Plugin";
import { PluginId } from "@loft/domain/Plugin";
import type { ThreadId } from "@loft/domain/Thread";
import { Projections } from "@loft/plugin/server/Projections";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { afterEach, expect, layer } from "@effect/vitest";

import { History } from "../src/history/History.ts";
import { Plugins } from "../src/plugins/Plugins.ts";
import { Threads } from "../src/threads/Threads.ts";
import { hastened } from "./support/hastened.ts";
import { quiet, say, start, thread } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart, stopServer, startAnother } from "./support/loft/loftTest.ts";
import { loseDatabase } from "./support/loft/losable.ts";
import { texts } from "./support/plain.ts";

/** What a test has the projection do. */
const how: { fails: boolean; isSlow: boolean; largest: number; losesDatabaseAt: string | undefined } = {
  fails: false,
  isSlow: false,
  largest: 0,
  /** Once it is told of a message with this text, and before it has noted it. */
  losesDatabaseAt: undefined,
};
afterEach(() => {
  how.losesDatabaseAt = undefined;
  how.fails = false;
  how.isSlow = false;
  loseDatabase(false);
});

/** Notes each message as often as it is told of it, so what comes twice is there twice. */
const tallyOf = (version: number, id = "tally") => {
  const schema = `plugin_${id}`;
  return ServerPlugin.make({
    id,
    name: id,
    description: "",
    tables: {
      migrations: {
        "0001_Said": Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`
              CREATE TABLE ${sql(schema)}.said (
                seq serial PRIMARY KEY, branch_id uuid, position bigint, text text, version integer
              )
            `;
        }),
      },
    },
    layer: Projections.addMade(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const table = sql`${sql(schema)}.said`;
        return {
          name: "said",
          version,
          kinds: ["User"],
          clear: Effect.asVoid(query(sql`DELETE FROM ${table}`)),
          apply: Effect.fnUntraced(function* ({ items, deleted }) {
            how.largest = Math.max(how.largest, items.length);
            for (const { branchId, position, content } of items) {
              const text = content._tag === "User" ? content.text : "";
              if (id === "tally" && text === how.losesDatabaseAt) {
                how.losesDatabaseAt = undefined;
                loseDatabase(true);
              }
              yield* query(sql`
                INSERT INTO ${table} (branch_id, position, text, version)
                VALUES (${branchId}, ${position}, ${text}, ${version})
              `);
            }
            for (const { branchId, position } of deleted) {
              yield* query(sql`DELETE FROM ${table} WHERE branch_id = ${branchId} AND position = ${position}`);
            }
            if (how.isSlow && id === "tally") {
              // oxlint-disable-next-line loft/tests-wait -- this one is slow on purpose
              yield* Effect.sleep("100 millis");
            }
            if (how.fails && id === "tally") {
              return yield* Effect.die(new Error("a statement failed", { cause: new Error("no luck") }));
            }
          }),
        };
      }),
    ),
  });
};
const other = tallyOf(1, "other");
/** What a projection waits before it tries again, and until it looks whether another server is done. */
const clock = hastened("750 millis", "2250 millis", "6750 millis", "10 seconds");

const TALLY = PluginId.make("tally");
/** What is noted of a thread's messages, in the order it was. */
const noted = Effect.fnUntraced(function* (id: ThreadId, schema = "plugin_tally") {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ text: string; version: number }>`
    SELECT s.text, s.version FROM ${sql(schema)}.said s JOIN branches b ON b.id = s.branch_id
    WHERE b.thread_id = ${id} ORDER BY s.seq
  `;
  return rows.map(({ text }) => text);
});
const until = <A, E, R>(effect: Effect.Effect<A, E, R>, isIt: (found: A) => boolean) =>
  effect.pipe(waitUntil("as much, or as little, in what the projection has written", isIt));
const problems = Effect.gen(function* () {
  const infos = yield* Stream.runHead((yield* Plugins).infos);
  const all: ReadonlyArray<PluginInfo> = infos._tag === "Some" ? infos.value : [];
  return all.find(({ id }) => id === TALLY)?.problems ?? [];
});

layer(LoftThatStops({ plugins: [tallyOf(1), other], clock }), { excludeTestServices: true, timeout: "1 minute" })(
  (it) => {
    it.effect("follows what is said, in order, with what a fork shares once, also over a restart", () =>
      Effect.gen(function* () {
        const [id, forked] = yield* onServer(
          Effect.gen(function* () {
            const first = yield* thread();
            yield* say(first.id, "two");
            const second = yield* (yield* Threads).fork(first.id, 4);
            yield* say(second.id, "mine");
            yield* until(noted(second.id), ({ length }) => length === 1);
            return [first.id, second.id] as const;
          }),
        );
        yield* restart({ plugins: [tallyOf(1), other], clock });
        const seen = yield* onServer(
          Effect.gen(function* () {
            yield* say(id, "three");
            yield* until(noted(id), ({ length }) => length >= 3);
            return [
              yield* noted(id).pipe(stays(({ length }) => length === 3)),
              yield* noted(forked).pipe(stays(({ length }) => length === 1)),
            ];
          }),
        );
        expect(seen).toEqual([["test", "two", "three"], ["mine"]]);
      }),
    );

    it.effect("hears of what is deleted, and not of what a fork still shows", () =>
      onServer(
        Effect.gen(function* () {
          const threads = yield* Threads;
          const sql = yield* SqlClient.SqlClient;
          const { id } = yield* thread();
          yield* say(id, "shared");
          const branch = yield* (yield* History).branch(id);
          const forked = yield* threads.fork(id, 4);
          yield* say(id, "mine alone");
          const ofBranch = Effect.map(
            sql<{ text: string }>`SELECT text FROM plugin_tally.said WHERE branch_id = ${branch} ORDER BY seq`,
            (rows) => rows.map(({ text }) => text),
          );
          const before = yield* until(ofBranch, ({ length }) => length === 3);
          yield* sql`DELETE FROM threads WHERE id = ${id}`;
          yield* (yield* History).collect;
          // It looks again with the next that is said.
          yield* say(forked.id, "go on");
          const seen = { before, after: yield* until(ofBranch, ({ length }) => length < 3) };
          expect(seen).toEqual({ before: ["test", "shared", "mine alone"], after: ["test", "shared"] });
        }),
      ),
    );

    it.effect("is filled again in pieces when its version goes up", () =>
      Effect.gen(function* () {
        const id = yield* onServer(
          Effect.gen(function* () {
            const created = yield* thread();
            const sql = yield* SqlClient.SqlClient;
            const branch = yield* (yield* History).branch(created.id);
            yield* sql`
        INSERT INTO items (branch_id, position, kind, head, created_at)
        SELECT ${branch}, 100 + n, 'User', jsonb_build_object('_tag', 'User', 'text', 'm' || n), ${yield* now}
        FROM generate_series(1, 120) n
      `;
            return created.id;
          }),
        );
        how.largest = 0;
        yield* restart({ plugins: [tallyOf(2), other], clock });
        const seen = yield* onServer(
          Effect.gen(function* () {
            const all = yield* until(noted(id), ({ length }) => length >= 121);
            const sql = yield* SqlClient.SqlClient;
            const versions = yield* sql`SELECT DISTINCT version FROM plugin_tally.said`;
            return { all, versions };
          }),
        );
        expect(seen.all).toEqual(["test", ...Array.from({ length: 120 }, (_, index) => `m${index + 1}`)]);
        expect(seen.versions).toEqual([{ version: 2 }]);
        expect(how.largest).toBeLessThanOrEqual(50);
      }),
    );

    it.effect("stops with a word to people after it failed again and again, and holds up nobody", () =>
      onServer(
        Effect.gen(function* () {
          const { id } = yield* thread();
          yield* until(noted(id), ({ length }) => length === 1);
          how.fails = true;
          const answer = texts(yield* say(id, "still there?")).at(-1);
          const others = yield* until(noted(id, "plugin_other"), ({ length }) => length === 2);
          const stopped = yield* until(problems, ({ length }) => length > 0);
          const half = yield* noted(id);
          how.fails = false;
          const plugins = yield* Plugins;
          yield* plugins.turn(TALLY, false);
          yield* plugins.turn(TALLY, true);
          const after = yield* until(noted(id), ({ length }) => length === 2);
          const seen = { answer, others, stopped, half, after, problems: yield* problems };
          expect(seen.answer).toContain("still there?");
          expect(seen.others).toEqual(["test", "still there?"]);
          expect(seen.stopped).toEqual([{ about: "said", detail: "no luck" }]);
          // What it wrote before it failed is undone.
          expect(seen.half).toEqual(["test"]);
          expect(seen.after).toEqual(["test", "still there?"]);
          expect(seen.problems).toEqual([]);
        }),
      ),
    );

    it.effect("is told of once as its plugin is turned off", () =>
      onServer(
        Effect.gen(function* () {
          const plugins = yield* Plugins;
          const isWatching = yield* Latch.make();
          const watching = yield* plugins.infos.pipe(
            Stream.tap(() => isWatching.open),
            Stream.map((all) => all.find(({ id }) => id === "other")?.state._tag),
            Stream.take(3),
            Stream.runCollect,
            Effect.forkScoped,
          );
          yield* isWatching.await;
          yield* plugins.turn(PluginId.make("other"), false);
          yield* plugins.turn(PluginId.make("other"), true);
          const seen = yield* Fiber.join(watching);
          expect(seen).toEqual(["Running", "Off", "Running"]);
        }),
      ),
    );

    it.effect("waits while the database is away, longer than it would try again after a failure", () =>
      onServer(
        Effect.gen(function* () {
          const { id } = yield* thread();
          yield* until(noted(id), ({ length }) => length === 1);
          // The message is stored by then, or the projection would not have been told of it.
          how.losesDatabaseAt = "over the outage";
          yield* start(id, "over the outage");
          yield* Effect.sync(() => how.losesDatabaseAt).pipe(
            waitUntil("the database to be away", (text) => text === undefined),
          );
          // oxlint-disable-next-line loft/tests-wait -- longer than all attempts after a failure take together
          yield* Effect.sleep("2 seconds");
          loseDatabase(false);
          // The agent goes on by itself, and nobody is to find it at work.
          yield* quiet(id, 0);
          const all = yield* until(noted(id), ({ length }) => length >= 2);
          const seen = { all, problems: yield* problems };
          expect(seen).toEqual({ all: ["test", "over the outage"], problems: [] });
        }),
      ),
    );

    it.effect("is done by one of two servers on a database, and each thing once", () =>
      Effect.gen(function* () {
        yield* restart({ plugins: [tallyOf(2), other], clock });
        const another = yield* startAnother({ plugins: [tallyOf(2), other], clock });
        yield* another.run(Effect.void);
        // Long enough for the other to come to the same, where they have a connection each.
        how.isSlow = true;
        const id = yield* onServer(Effect.map(thread(), (created) => created.id));
        for (const text of ["a", "b"]) {
          yield* onServer(say(id, text));
        }
        yield* onServer(until(noted(id), ({ length }) => length >= 3));
        how.isSlow = false;
        // Whoever has done nothing may do it now.
        yield* stopServer;
        yield* another.run(say(id, "c"));
        const seen = yield* another.run(until(noted(id), ({ length }) => length >= 4));
        expect(seen).toEqual(["test", "a", "b", "c"]);
        yield* another.stop;
      }),
    );

    it.effect("leaves alone what a newer version has filled", () =>
      Effect.gen(function* () {
        yield* restart({ plugins: [tallyOf(1), other], clock });
        const [problem] = yield* onServer(until(problems, ({ length }) => length > 0));
        expect(problem?.detail).toContain("A newer version");
      }),
    );
  },
);
