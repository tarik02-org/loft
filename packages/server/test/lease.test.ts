// @module-tag database
import { databaseNow } from "@loft/database/time";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Fiber from "effect/Fiber";
import * as Deferred from "effect/Deferred";
import * as TestClock from "effect/testing/TestClock";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { acquireLease, heldElsewhere } from "../src/agent/threadLease.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";
import { threadRow } from "./support/loft/threadRow.ts";

const newThread = Effect.flatMap(SqlClient.SqlClient, threadRow);
const newHolder = () => crypto.randomUUID();
const expire = (id: ThreadId) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`UPDATE thread_leases SET expires_at = ${databaseNow} - interval '1 second' WHERE thread_id = ${id}`,
  );

layer(MigratedDatabase)("the lease of a thread", (it) => {
  it.effect("is refused at once while another server has the thread, and there for whoever comes after that", () =>
    Effect.gen(function* () {
      const id = yield* newThread;
      const [one, other] = [newHolder(), newHolder()];
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* acquireLease(id, one);
          expect(yield* Effect.scoped(Effect.flip(acquireLease(id, other)))).toMatchObject({ _tag: "LeaseLost" });
          expect(yield* heldElsewhere(id, other)).toBeGreaterThan(0);
          expect(yield* heldElsewhere(id, one)).toBeUndefined();
        }),
      );
      // It is given back with the scope.
      expect(yield* heldElsewhere(id, other)).toBeUndefined();
      yield* Effect.scoped(Effect.andThen(acquireLease(id, other), heldElsewhere(id, one))).pipe(
        Effect.map((left) => {
          expect(left).toBeGreaterThan(0);
        }),
      );
    }),
  );

  it.effect("lets nobody write any more whose thread another server has taken over", () =>
    Effect.gen(function* () {
      const id = yield* newThread;
      const [one, other] = [newHolder(), newHolder()];
      const mine = yield* acquireLease(id, one);
      yield* mine.check;
      yield* expire(id);
      const theirs = yield* acquireLease(id, other);
      expect(yield* Effect.flip(mine.check)).toMatchObject({ _tag: "LeaseLost", threadId: id });
      yield* theirs.check;
    }),
  );

  it.effect("refuses writes even before another server takes an expired lease", () =>
    Effect.gen(function* () {
      const id = yield* newThread;
      const mine = yield* acquireLease(id, newHolder());
      yield* expire(id);
      expect(yield* Effect.flip(mine.check)).toMatchObject({ _tag: "LeaseLost" });
    }),
  );

  it.effect("checks expiry after a guarded write has waited for the lease row", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const id = yield* newThread;
      const mine = yield* acquireLease(id, newHolder());
      const locked = yield* Deferred.make<void>();

      const holding = yield* Effect.gen(function* () {
        yield* sql`SELECT 1 FROM thread_leases WHERE thread_id = ${id} FOR UPDATE`;
        yield* Deferred.succeed(locked, undefined);
        yield* Effect.andThen(
          sql`SELECT pg_stat_clear_snapshot()`,
          sql`
            SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
              AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
          `,
        ).pipe(waitUntil("the guarded write to wait", (found) => found.length > 0));
        yield* sql`UPDATE thread_leases SET expires_at = ${databaseNow} WHERE thread_id = ${id}`;
      }).pipe(sql.withTransaction, Effect.forkChild);

      yield* Deferred.await(locked);
      const result = yield* Effect.result(mine.guarded(Effect.void));
      yield* Fiber.join(holding);
      expect(result).toMatchObject({ _tag: "Failure", failure: { _tag: "LeaseLost" } });
    }),
  );

  it.effect("signals a paused owner on renewal instead of reviving its expired lease", () =>
    Effect.gen(function* () {
      const id = yield* newThread;
      const mine = yield* acquireLease(id, newHolder());
      yield* expire(id);
      yield* TestClock.adjust("11 seconds");
      expect(yield* heldElsewhere(id, newHolder())).toBeUndefined();
      expect(yield* Effect.flip(Deferred.await(mine.gone))).toMatchObject({ _tag: "LeaseLost" });
    }),
  );

  it.effect("is another one each time, also for the same server", () =>
    Effect.gen(function* () {
      const id = yield* newThread;
      const holder = newHolder();
      const before = yield* acquireLease(id, holder);
      const after = yield* acquireLease(id, holder);
      expect(yield* Effect.flip(before.check)).toMatchObject({ _tag: "LeaseLost" });
      yield* after.check;
    }),
  );
});
