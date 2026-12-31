import * as PgClient from "@effect/sql-pg/PgClient";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Reactivity from "effect/reactivity/Reactivity";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { postgresOptions } from "../statements.ts";

/** Of this process, whatever variables a test gives to what it tries. */
const url = Config.String("LOFT_TEST_DATABASE_URL")
  .parse(ConfigProvider.fromEnv())
  .pipe(
    Effect.catch(() =>
      Effect.die(
        new Error("What starts a database has the tag `database`, and a server for it: docs/internals/testing.md"),
      ),
    ),
  );

/** The driver's actual error when a row is too large, on a connection with a small limit. */
export const oversizedRowError = Effect.gen(function* () {
  const server = yield* url;
  const sql = yield* PgClient.make({ url: Redacted.make(server), maxMessageSize: 1024 });
  return yield* Effect.flip(sql`SELECT repeat('x', 2048)`);
}).pipe(Effect.scoped, Effect.provide(Reactivity.layer));

const at = (server: string, name: string) => {
  const own = new URL(server);
  own.pathname = `/${name}`;
  return PgClient.layer(postgresOptions(Redacted.make(own.href)));
};
const nameOf = (kind: string) => `loft_${kind}_${crypto.randomUUID().replaceAll("-", "")}`;

/**
 * PostgreSQL first writes to the disk what all tests have changed, which took a minute where many of them ran. It goes on
 * with that by itself, also when this process has ended. So nobody waits for longer, as they would for a fault of theirs.
 */
const LONGEST_DROP = "20 seconds";
const drop = Effect.fnUntraced(function* (server: string, name: string) {
  // On a connection of its own: that of whoever leaves is closed.
  const dropping = yield* PgClient.make({ url: Redacted.make(server), maxConnections: 1 }).pipe(
    Effect.flatMap((sql) => sql`DROP DATABASE ${sql(name)} WITH (FORCE)`),
    Effect.scoped,
    Effect.ignore,
    Effect.forkDetach,
  );
  yield* Effect.timeoutOption(Effect.interruptible(Fiber.join(dropping)), LONGEST_DROP);
});

/** A new database on that server, which goes with the scope, so that tests can use the server at the same time. */
const ownDatabase = Effect.fnUntraced(function* (server: string, template = "template1") {
  const sql = yield* PgClient.make({ url: Redacted.make(server), maxConnections: 1 });
  const name = nameOf("test");
  yield* Effect.acquireRelease(sql`CREATE DATABASE ${sql(name)} TEMPLATE ${sql(template)}`, () => drop(server, name));
  return at(server, name);
});

/** An empty database on the PostgreSQL server at `LOFT_TEST_DATABASE_URL`, whose user may make them. */
export const DatabaseTest: Layer.Layer<SqlClient.SqlClient, SqlError.SqlError> = Layer.provide(
  Layer.unwrap(Effect.flatMap(url, (server) => ownDatabase(server))),
  Reactivity.layer,
);

/** The database that the others are copied from. Whoever comes first makes it, and the others wait. */
const templateFor = Effect.fnUntraced(function* <E>(
  server: string,
  version: string,
  fill: Effect.Effect<unknown, E, SqlClient.SqlClient>,
) {
  const sql = yield* PgClient.make({ url: Redacted.make(server), maxConnections: 1 });
  const template = `loft_template_${version}`;
  // It goes with the connection.
  yield* sql`SELECT pg_advisory_lock(hashtext(${template}))`;
  const [known] = yield* sql`SELECT 1 FROM pg_database WHERE datname = ${template}`;
  if (known === undefined) {
    // One that was filled by half is never taken for the template.
    const name = nameOf("test");
    yield* sql`CREATE DATABASE ${sql(name)}`;
    yield* Effect.provide(fill, at(server, name));
    yield* sql`ALTER DATABASE ${sql(name)} RENAME TO ${sql(template)}`;
  }
  return template;
}, Effect.scoped);

/** One that `fill` has filled, which happens once for a `version`: the others are copies. */
export const filledDatabase = <E, V>(
  version: Effect.Effect<string, V>,
  fill: Effect.Effect<unknown, E, SqlClient.SqlClient>,
): Layer.Layer<SqlClient.SqlClient, E | V | SqlError.SqlError> =>
  Layer.provide(
    Layer.unwrap(
      Effect.gen(function* () {
        const server = yield* url;
        return yield* ownDatabase(server, yield* templateFor(server, yield* version, fill));
      }),
    ),
    Reactivity.layer,
  );
