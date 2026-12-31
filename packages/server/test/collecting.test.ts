// @module-tag database
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { History } from "../src/history/History.ts";
import { say, thread } from "./support/loft/acting.ts";
import { LoftTest, runOutside } from "./support/loft/loftTest.ts";
import { texts } from "./support/plain.ts";

/** Where what refers to `contents` and to `stored_files` is looked at before one of them is deleted. */
const REFERRING = {
  contents: ["item_parts", "prepared", "session_parts"],
  stored_files: ["attachments", "uploads"],
};

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("leaves a thread its history that begins while what nobody needs is collected", () =>
    Effect.gen(function* () {
      const { collect } = yield* History;
      const sql = yield* SqlClient.SqlClient;
      const [isHeld, isFree] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
      // It has noted by then what is shown, and waits for this before it deletes anything.
      const hold = Effect.flatMap(SqlClient.SqlClient, (outside) =>
        outside.withTransaction(
          outside`LOCK TABLE projections IN EXCLUSIVE MODE`.pipe(
            Effect.andThen(Deferred.succeed(isHeld, undefined)),
            Effect.andThen(Deferred.await(isFree)),
          ),
        ),
      );
      const holding = yield* Effect.forkChild(runOutside(hold));
      yield* Deferred.await(isHeld);
      const collecting = yield* Effect.forkChild(collect);
      yield* sql`
          SELECT 1 FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%FROM projections ORDER BY%'
        `.pipe(waitUntil("the collection to wait", (waiting) => waiting.length > 0));
      const { id } = yield* thread();
      yield* Deferred.succeed(isFree, undefined);
      yield* Effect.all([Fiber.join(holding), Fiber.join(collecting)]);
      const answer = texts(yield* say(id, "still there?")).at(-1);
      expect(answer).toContain("still there?");
    }),
  );
  it.effect("knows all tables that refer to what it deletes, or it would fail each time", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const of = (table: string) =>
        Effect.map(
          sql`
            SELECT DISTINCT conrelid::regclass::text AS name FROM pg_constraint
            WHERE contype = 'f' AND confrelid = ${table}::text::regclass ORDER BY 1
          `,
          (rows) => rows.map(({ name }) => String(name)),
        );
      const found = { contents: yield* of("contents"), stored_files: yield* of("stored_files") };
      // One more has to be in `history/collect.ts` or `files/StoredFileStoreLive.ts`, and here.
      expect(found).toEqual(REFERRING);
    }),
  );
});
