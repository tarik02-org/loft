// @module-tag database
import type { SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";
import { rows as rowsOf } from "@loft/database/Store";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { forFile } from "@loft/domain/testing/forFile";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { entryPartsOf, forkRows, makeSessionRows } from "../src/server/SessionRows.ts";
import { migrateTables } from "./kit.ts";

const runtime = await forFile(Layer.build(Layer.provideMerge(Layer.effectDiscard(migrateTables), DatabaseTest)));
const run = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) => Effect.provideContext(effect, runtime);

const picture = () => Base64.encode(globalThis.crypto.getRandomValues(new Uint8Array(30_000)));
const uuid = () => globalThis.crypto.randomUUID();
/** What a tool answered, as the program writes it: with each picture twice. */
const answered = (...shown: ReadonlyArray<string>): SessionStoreEntry => {
  const content = shown.map((data) => ({
    type: "image",
    source: { type: "base64", media_type: "image/png", data },
  }));
  return {
    type: "user",
    uuid: uuid(),
    timestamp: "2027-01-02T12:00:00.000Z",
    sessionId: "s",
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: "🖼", content }] },
    toolUseResult: content,
  };
};

const linesOf = Effect.fnUntraced(function* (session: string) {
  const all = yield* (yield* makeSessionRows(session)).load("");
  return all.map(({ entry }) => JSON.stringify(entry));
});
const begun = Effect.fnUntraced(function* (...entries: ReadonlyArray<SessionStoreEntry>) {
  const session = uuid();
  const rows = yield* makeSessionRows(session);
  yield* rows.begin(undefined);
  yield* rows.append(Effect.void, "", entries);
  return { session, lines: entries.map((entry) => JSON.stringify(entry)), ...rows };
});
/** One whose lines are from before there was a place for pictures. */
const old = Effect.fnUntraced(function* (...entries: ReadonlyArray<SessionStoreEntry>) {
  const sql = yield* SqlClient.SqlClient;
  const { session, lines } = yield* begun();
  const whole = entries.map((entry) => JSON.stringify(entry));
  for (const [nth, entry] of entries.entries()) {
    yield* sql`
      WITH line AS (
        INSERT INTO plugin_claude.entries (session_id, subpath, uuid, entry)
        VALUES (${session}, '', ${entry.uuid ?? null}, ${whole[nth]}) RETURNING session_id, n
      ) INSERT INTO plugin_claude.whole_entries SELECT * FROM line
    `;
  }
  return { session, lines: [...lines, ...whole] };
});

const pictures = (all: ReadonlyArray<string>) => all.flatMap((text) => text.match(/"data":"[^"]+"/g) ?? []);

const asSizes = rowsOf(Schema.Struct({ size: Schema.Int }));
const sizes = (session: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql`
      SELECT length(entry) AS size FROM plugin_claude.entries WHERE session_id = ${session} ORDER BY n
    `.pipe(
      asSizes,
      Effect.map((found) => found.map(({ size }) => size)),
    ),
  );
const count = (table: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql`SELECT count(*)::int AS size FROM ${sql(`plugin_claude.${table}`)}`.pipe(
      asSizes,
      Effect.map(([found]) => found?.size),
    ),
  );
const shorten = Effect.flatMap(SqlClient.SqlClient, (sql) => entryPartsOf(sql).shortenNext);
const shortenAll = Effect.gen(function* () {
  let all = 0;
  while ((yield* shorten) !== undefined) {
    all += 1;
  }
  return all;
});

it.live("keeps a picture once, whoever has it, and gives each line back as it was", () =>
  run(
    Effect.gen(function* () {
      const [one, other] = [picture(), picture()];
      const first = yield* begun(answered(one, other), { type: "summary", text: "none here" }, answered(other));
      expect(yield* linesOf(first.session)).toEqual(first.lines);
      expect(Math.max(...(yield* sizes(first.session)))).toBeLessThan(1000);
      expect(yield* count("contents")).toBe(2);

      const second = yield* begun(answered(one));
      expect(yield* count("contents")).toBe(2);
      yield* first.forget;
      expect(yield* count("contents")).toBe(1);
      expect(yield* linesOf(second.session)).toEqual(second.lines);
      yield* second.forget;
      expect([yield* count("contents"), yield* count("entry_parts")]).toEqual([0, 0]);
    }),
  ),
);

it.live("keeps no picture of a line that it has already", () =>
  run(
    Effect.gen(function* () {
      const line = answered(picture());
      const { append, forget, lines, session } = yield* begun(line);
      yield* append(Effect.void, "", [{ ...answered(picture()), uuid: line.uuid ?? "" }]);
      expect(yield* linesOf(session)).toEqual(lines);
      expect(yield* count("contents")).toBe(1);
      yield* forget;
    }),
  ),
);

it.live("leaves lines whole that are only there until their turn is over", () =>
  run(
    Effect.gen(function* () {
      const session = uuid();
      const { append, begin, forget, livesIn, settle } = yield* makeSessionRows(session);
      yield* begin(undefined);
      yield* livesIn("signed-in");
      const last = yield* append(Effect.void, "", [answered(picture())]);
      expect(yield* count("contents")).toBe(0);
      yield* settle(last);
      expect(yield* sizes(session)).toEqual([0]);
      yield* forget;
    }),
  ),
);

it.live("keeps bytes that another session takes up while the last one that had them is forgotten", () =>
  run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const line = answered(picture());
      const first = yield* begun(line);
      const second = yield* begun();
      const [isWritten, mayEnd] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
      const writing = yield* Effect.forkChild(
        sql.withTransaction(
          second
            .append(Effect.void, "", [line])
            .pipe(Effect.andThen(Deferred.succeed(isWritten, undefined)), Effect.andThen(Deferred.await(mayEnd))),
        ),
      );
      yield* Deferred.await(isWritten);
      const forgetting = yield* Effect.forkChild(first.forget);
      yield* sql`
        SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'
      `.pipe(waitUntil("it waits for the bytes", (waiting) => waiting.length > 0));
      yield* Deferred.succeed(mayEnd, undefined);
      yield* Fiber.join(writing);
      yield* Fiber.join(forgetting);
      expect(yield* linesOf(second.session)).toEqual(first.lines);
      yield* second.forget;
      expect(yield* count("contents")).toBe(0);
    }),
  ),
);

it.live("shortens old lines one by one, and goes on where somebody stopped", () =>
  run(
    Effect.gen(function* () {
      const shared = picture();
      const { lines, session } = yield* old(answered(shared), answered(picture(), shared), answered(picture()));
      const whole = yield* sizes(session);
      expect(yield* shorten).toEqual({ taken: expect.any(Number) });
      expect((yield* sizes(session)).filter((size, nth) => size < (whole[nth] ?? 0))).toHaveLength(1);
      expect(yield* linesOf(session)).toEqual(lines);

      // A fork made meanwhile has lines of both kinds.
      const at: unknown = JSON.parse(lines[2] ?? "").uuid;
      const fork = uuid();
      expect(yield* forkRows({ native: session, at: String(at) }, fork)).toBe(true);
      expect(pictures(yield* linesOf(fork))).toEqual(pictures(lines));
      expect(Math.max(...(yield* sizes(fork)))).toBeLessThan(2000);

      // Stopped in the middle of one, nothing of that has happened.
      const sql = yield* SqlClient.SqlClient;
      yield* Effect.exit(sql.withTransaction(Effect.andThen(shorten, Effect.fail("stopped"))));
      expect(yield* count("whole_entries")).toBe(2);

      expect(yield* shortenAll).toBe(2);
      expect(yield* linesOf(session)).toEqual(lines);
      expect([Math.max(...(yield* sizes(session))) < 1000, yield* count("contents")]).toEqual([true, 3]);
      yield* (yield* makeSessionRows(session)).forget;
      expect(pictures(yield* linesOf(fork))).toEqual(pictures(lines));
      yield* (yield* makeSessionRows(fork)).forget;
      expect(yield* count("contents")).toBe(0);
    }),
  ),
);

it.live("shares old lines among servers, and waits for none that somebody has", () =>
  run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { lines, session } = yield* old(...Array.from({ length: 12 }, () => answered(picture())));
      const [isHeld, mayEnd] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
      const holding = yield* Effect.forkChild(
        sql.withTransaction(
          shorten.pipe(Effect.andThen(Deferred.succeed(isHeld, undefined)), Effect.andThen(Deferred.await(mayEnd))),
        ),
      );
      yield* Deferred.await(isHeld);
      const [one, other] = yield* Effect.all([shortenAll, shortenAll], { concurrency: 2 });
      expect(one + other).toBe(11);
      // Who works in the session meanwhile does not wait either.
      const line = answered(picture());
      yield* (yield* makeSessionRows(session)).append(Effect.void, "", [line]);
      yield* Deferred.succeed(mayEnd, undefined);
      yield* Fiber.join(holding);
      expect(yield* count("whole_entries")).toBe(0);
      expect(yield* linesOf(session)).toEqual([...lines, JSON.stringify(line)]);
      yield* (yield* makeSessionRows(session)).forget;
    }),
  ),
);

it.live("leaves an old line as it is that cannot be shortened, and goes on with the others", () =>
  run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const broken = answered(picture());
      const { lines, session } = yield* old(answered(picture()), broken, answered(picture()));
      yield* sql`
        CREATE FUNCTION plugin_claude.refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE 'no'; END $$
      `;
      yield* sql`
        CREATE TRIGGER refuse BEFORE UPDATE ON plugin_claude.entries FOR EACH ROW
        WHEN (OLD.uuid = ${sql.literal(`'${broken.uuid}'`)}) EXECUTE FUNCTION plugin_claude.refuse()
      `;
      expect(yield* shortenAll).toBe(3);
      expect(yield* linesOf(session)).toEqual(lines);
      const left = yield* sizes(session);
      expect(left.map((size) => size > 1000)).toEqual([false, true, false]);
      yield* sql`DROP TRIGGER refuse ON plugin_claude.entries`;
      yield* (yield* makeSessionRows(session)).forget;
    }),
  ),
);
