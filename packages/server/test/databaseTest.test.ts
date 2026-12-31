// @module-tag database
import * as PgClient from "@effect/sql-pg/PgClient";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

const POSTGRES = process.env["LOFT_TEST_DATABASE_URL"] ?? "";

// PostgreSQL first writes to the disk what all tests have changed, which took a minute where many of them ran.
it.live("keeps nobody waiting for long until a database of tests is gone", () =>
  Effect.gen(function* () {
    const names = yield* Effect.gen(function* () {
      const server = yield* SqlClient.SqlClient;
      const scope = yield* Scope.make();
      const own = Context.get(yield* Scope.provide(Layer.build(Layer.fresh(DatabaseTest)), scope), SqlClient.SqlClient);
      const [{ name } = { name: "" }] = yield* own<{ name: string }>`SELECT current_database() AS name`;
      const isThere = Effect.map(
        server`SELECT 1 FROM pg_database WHERE datname = ${name}`,
        (found) => found.length > 0,
      );

      const during = yield* server.withTransaction(
        Effect.gen(function* () {
          // Nobody can delete it until this ends.
          yield* server`COMMENT ON DATABASE ${server(name)} IS 'in use'`;
          const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void));
          // Time stands still until then, as opening a connection also ends after some seconds.
          yield* server`SELECT 1 FROM pg_locks JOIN pg_database ON objid = pg_database.oid
            WHERE classid = 'pg_database'::regclass AND datname = ${name} AND NOT granted`.pipe(
            waitUntil("the deletion to wait for its turn", (found) => found.length > 0),
          );
          yield* TestClock.adjust("20 seconds");
          yield* Fiber.join(closing);
          return yield* isThere;
        }),
      );
      yield* isThere.pipe(waitUntil("the database to be gone", (found) => !found));
      return { name, during };
    }).pipe(
      Effect.provide(Layer.merge(PgClient.layer({ url: Redacted.make(POSTGRES) }), TestClock.layer())),
      Effect.scoped,
    );
    expect(names).toEqual({ name: expect.stringMatching(/^loft_test_/), during: true });
  }),
);
